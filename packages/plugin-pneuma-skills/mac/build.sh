#!/bin/sh
# Builds the plugin's preview for the Pneuma Base desktop panel into <ui directory>/SkillsDesk.bundle,
# signed with <identity> ("-" for ad hoc). Apple-silicon Macs only, as the app is.
#   mac/build.sh <ui directory> [<identity>]
set -eu
cd "$(dirname "$0")"
[ $# -ge 1 ] || { echo "usage: mac/build.sh <ui directory> [<identity>]" >&2; exit 1; }
ui=$1
sign=${2:--}
swift build -c release --product SkillsDesk >/dev/null
lib="$(swift build -c release --show-bin-path)/libSkillsDesk.dylib"
bundle="$ui/SkillsDesk.bundle"
rm -rf "$bundle"
mkdir -p "$bundle/Contents/MacOS"
cp "$lib" "$bundle/Contents/MacOS/SkillsDesk"
cp Info.plist "$bundle/Contents/Info.plist"
codesign --force --sign "$sign" --timestamp=none "$bundle"
