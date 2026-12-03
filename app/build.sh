#!/bin/sh
# Builds app/dist/Pneuma Base.app from this checkout: self-contained and signed. Inside are a Node
# program and the command line (with the management pages, the seven built-in plugins and their previews
# for the desktop panel, the local folder's storage provider and the contract suite's program); the app
# runs only those. THIRD-PARTY-NOTICES.md in Contents/Resources/ lists the work of others it carries.
# One command, no Xcode project.
#   app/build.sh [--node <path>] [--sign <identity>] [--dist]
# The Node is --node, else $PNEUMA_BASE_NODE, else the `node` on PATH. It must meet the command line's
# Node floor and depend on nothing outside macOS itself, as the builds from nodejs.org do; Homebrew's
# does not. --dist also zips the app into app/dist/ for someone to download, and needs the Node's LICENSE
# beside its bin/, as nodejs.org's archive unpacked whole has it.
# The signer is --sign, else $PNEUMA_BASE_SIGN, else the first Apple Development certificate in the
# keychain, else none ("-", ad hoc). An ad hoc signature names this one build, so macOS takes every
# rebuild for a new app and asks again for the folders and the clipboard it was allowed; a certificate's
# signature names the same app each time. With --dist the default is ad hoc: a certificate carries its
# owner's name into the zip.
set -eu
cd "$(dirname "$0")"
repo=$(cd .. && pwd)

node=${PNEUMA_BASE_NODE:-}
sign=${PNEUMA_BASE_SIGN:-}
dist=no
while [ $# -gt 0 ]; do
  case $1 in
    --node) node=$2; shift 2 ;;
    --sign) sign=$2; shift 2 ;;
    --dist) dist=yes; shift ;;
    *) echo "usage: app/build.sh [--node <path>] [--sign <identity>] [--dist]" >&2; exit 1 ;;
  esac
done
if [ -z "$sign" ]; then
  [ $dist = yes ] || sign=$(security find-identity -v -p codesigning 2>/dev/null | awk '/"Apple Development: / && !/CSSMERR/ { print $2; exit }')
  [ -n "$sign" ] || sign=-
fi
[ -n "$node" ] || node=$(command -v node || true)
[ -n "$node" ] && [ -x "$node" ] || { echo "no Node found: give one with --node <path>" >&2; exit 1; }
node=$(realpath "$node")

# What the node links outside /usr/lib and /System: none, or it will not run on a machine without them.
outside=$(otool -L "$node" | tail -n +2 | awk '{ print $1 }' | grep -v -e '^/usr/lib/' -e '^/System/Library/' || true)
if [ -n "$outside" ]; then
  version=$("$node" -p process.version)
  echo "$node is not a Node that stands alone: it needs" >&2
  echo "$outside" | sed 's/^/  /' >&2
  echo "Use a build from nodejs.org, e.g. https://nodejs.org/dist/$version/node-$version-darwin-$(uname -m | sed 's/x86_64/x64/').tar.xz, with --node <its bin/node>." >&2
  exit 1
fi
# Node's license travels with it into THIRD-PARTY-NOTICES.md: nodejs.org's archive has it beside bin/.
# A zip for others needs it; a build for this Mac goes without and says so.
node_license=$(dirname "$(dirname "$node")")/LICENSE
if [ ! -f "$node_license" ]; then
  [ $dist = no ] || { echo "$node has no LICENSE at $node_license: --dist needs the node of nodejs.org's archive unpacked whole (<folder>/bin/node beside <folder>/LICENSE)" >&2; exit 1; }
  echo "$node has no LICENSE at $node_license: the app's THIRD-PARTY-NOTICES.md leaves Node out" >&2
  node_license=
fi

(cd .. && { [ -d node_modules ] || pnpm install --frozen-lockfile; } && pnpm build)
"$node" --input-type=module -e "
  const { meetsNodeFloor, NODE_FLOOR } = await import('$repo/packages/cli/dist/node-floor.js')
  if (!meetsNodeFloor(process.versions.node)) { console.error('$node is Node ' + process.versions.node + '; the command line needs ' + NODE_FLOOR + ' or later.'); process.exit(1) }"
version=$("$node" --input-type=module -e "console.log((await import('$repo/packages/sdk/dist/index.js')).PNEUMA_BASE_VERSION)")

swift build -c release --product PneumaBase
bin="$(swift build -c release --show-bin-path)/PneumaBase"

# The command line as its package file carries it: dist/, the bundled workspace packages, PLUGINS.md, LICENSE.
rm -rf .build/app-stage
mkdir -p .build/app-stage
"$node" "$repo/scripts/pack-dist.mjs" --out .build/app-stage >/dev/null
tar -xzf ".build/app-stage/pneuma-base-$version.tgz" -C .build/app-stage

app="dist/Pneuma Base.app"
contents="$app/Contents"
rm -rf "dist/Pneuma Base.app"
mkdir -p "$contents/MacOS" "$contents/Resources"
cp "$bin" "$contents/MacOS/Pneuma Base"
cp "$node" "$contents/MacOS/node"
mv .build/app-stage/package "$contents/Resources/cli"
# Storage's programs come inside the command line's package: the local folder's provider and the contract
# suite's program, built on this Mac. The product is for Apple-silicon Macs only.
kbin="$contents/Resources/cli/node_modules/@pneuma-base/kernel/bin"
for program in pneuma-base-core pneuma-base-contract; do [ -x "$kbin/$program" ] || { echo "$kbin/$program is missing" >&2; exit 1; }; done
[ "$(cat "$kbin/platform")" = darwin-arm64 ] || { echo "storage's programs are built for $(cat "$kbin/platform"); the app is for darwin-arm64: build it on an Apple-silicon Mac" >&2; exit 1; }
# Built-in plugins' previews for the desktop panel (PLUGINS.md 4.6), built on this Mac into their
# ui directories and signed as the app is.
for plugin in ../packages/plugin-*/mac/build.sh; do
  [ -f "$plugin" ] || continue
  name=$(basename "$(dirname "$(dirname "$plugin")")")
  sh "$plugin" "$contents/Resources/cli/node_modules/@pneuma-base/$name/ui" "$sign"
done
# The notices of the work of others the app carries: what the command line's package carries, and the Node.
if [ -n "$node_license" ]; then
  "$node" "$repo/scripts/notices.mjs" --package "$contents/Resources/cli" --node "$node" --out "$contents/Resources/THIRD-PARTY-NOTICES.md"
else
  "$node" "$repo/scripts/notices.mjs" --package "$contents/Resources/cli" --out "$contents/Resources/THIRD-PARTY-NOTICES.md"
fi
cp Resources/shell.js Resources/parent-watch.mjs "$contents/Resources/"
cp -R Resources/locales "$contents/Resources/"
# The desktop panel draws agents by the same icons as the pages.
mkdir -p "$contents/Resources/agents"
cp ../packages/viewer/web/src/agents/*.svg ../packages/viewer/web/src/agents/NOTICE.md "$contents/Resources/agents/"
sed -e "s|@VERSION@|$version|" Resources/Info.plist > "$contents/Info.plist"
sh Icon/compile.sh "$contents/Resources"
# A node signed by its maker keeps that signature; one that is not is signed as the app is.
codesign --verify "$contents/MacOS/node" 2>/dev/null || codesign --force --sign "$sign" --timestamp=none "$contents/MacOS/node"
codesign --force --sign "$sign" --timestamp=none "$app"
signer=$(codesign -dvv "$app" 2>&1 | sed -n 's/^Authority=//p' | head -1)
echo "built $(pwd)/$app: Node $("$node" -p process.versions.node) ($(lipo -archs "$node")), command line $version, $(du -sh "$app" | cut -f1), signed ${signer:-ad hoc}"

if [ $dist = yes ]; then
  zip="dist/Pneuma-Base-$version-$(lipo -archs "$node" | tr ' ' '-').zip"
  rm -f "$zip"
  ditto -c -k --keepParent "$app" "$zip"
  echo "zipped $(pwd)/$zip: $(du -h "$zip" | cut -f1)"
fi
