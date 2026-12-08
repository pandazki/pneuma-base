// The package PneumaSpace on Cloudflare takes for a static app (contract pneuma-space.cf/1): JSON with
// the manifest and every file of the site, base64 under public/, with its content type. Its sha256 is
// the content id, and the digest the control API reports for the published release, so equal content has
// an equal id before anything is uploaded. The bytes depend only on the files (the kit hands them sorted
// by path). What the contract refuses is told here, before anything is sent.
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import type { SiteFile } from '@pneuma-base/sdk/kit'
import { tr } from './tr.js'

const MAX_FILES = 256
/** What a PneumaSpace on Cloudflare takes per package when it does not say: the limit before it became a setting of the installation. */
export const DEFAULT_PACKAGE_BYTES = 4 * 1024 * 1024
const MAX_PATH = 300
const DIR = 'public'
/** As the control API normalizes a static manifest, so the one sent is the one stored. */
export const MANIFEST = { contract: 'pneuma-space.cf/1', runtime: 'static', entry: `${DIR}/index.html`, capabilities: { static: { dir: DIR } } } as const

/** sha256 hex of a package's bytes. */
export type Digest = string & { readonly __brand: 'Digest' }
export type Package = { bytes: Buffer; digest: Digest; files: number }

const TEXT = '; charset=utf-8'
const TYPES: Record<string, string> = {
  '.html': `text/html${TEXT}`,
  '.htm': `text/html${TEXT}`,
  '.css': `text/css${TEXT}`,
  '.js': `text/javascript${TEXT}`,
  '.mjs': `text/javascript${TEXT}`,
  '.cjs': `text/javascript${TEXT}`,
  '.json': 'application/json',
  '.map': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.txt': `text/plain${TEXT}`,
  '.md': `text/markdown${TEXT}`,
  '.csv': `text/csv${TEXT}`,
  '.xml': 'application/xml',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.bmp': 'image/bmp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.pdf': 'application/pdf',
  '.wasm': 'application/wasm',
  '.zip': 'application/zip',
}

/** The content type a file is served with; PneumaSpace serves it with nosniff, so a script or a font typed wrong does not load. */
const contentType = (path: string): string => TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream'

export async function packageOf(files: readonly SiteFile[]): Promise<Package> {
  const entries = await Promise.all(files.map(async (f) => ({ path: `${DIR}/${f.path}`, body: (await readFile(f.abs)).toString('base64'), contentType: contentType(f.path) })))
  const bytes = Buffer.from(JSON.stringify({ manifest: MANIFEST, files: entries }))
  return { bytes, digest: createHash('sha256').update(bytes).digest('hex') as Digest, files: entries.length }
}

const MiB = 1024 * 1024

/** Why a site path is one the contract refuses, or null: at most 300 characters in the package, no control characters, no backslash, no empty, `.` or `..` part. */
function badPath(path: string): string | null {
  const quoted = JSON.stringify(path)
  if (`${DIR}/${path}`.length > MAX_PATH) return tr`文件路径 ${quoted} 过长（包中的路径最多 300 个字符），Cloudflare 上的 PneumaSpace 不接受`
  if ([...path].some((c) => c.charCodeAt(0) < 0x20)) return tr`文件路径 ${quoted} 含控制字符，Cloudflare 上的 PneumaSpace 不接受`
  if (path.includes('\\')) return tr`文件路径 ${quoted} 含反斜杠，Cloudflare 上的 PneumaSpace 不接受`
  if (path.split('/').some((p) => p === '' || p === '.' || p === '..')) return tr`文件路径 ${quoted} 含空段、. 或 ..，Cloudflare 上的 PneumaSpace 不接受`
  return null
}

/** What both kinds of PneumaSpace refuse: a site served from its top needs a page there. */
export const NO_INDEX = tr`站点根目录缺少 index.html`

/**
 * What PneumaSpace on Cloudflare would refuse in this site, in words for the owner, with the number and
 * the limit; null when it takes it. `packageBytes`: the most it takes in one package, as it says.
 */
export function refusal(files: readonly SiteFile[], pkg: Package, packageBytes: number): string | null {
  if (files.length === 0) return tr`站点中没有文件`
  if (files.length > MAX_FILES) return tr`站点有 ${files.length} 个文件，Cloudflare 上的 PneumaSpace 每个应用最多 ${MAX_FILES} 个`
  if (pkg.bytes.length > packageBytes) return tr`站点打包后 ${(pkg.bytes.length / MiB).toFixed(2)} MiB，此 PneumaSpace 每个包最多 ${+(packageBytes / MiB).toFixed(2)} MiB（文件以 base64 编码写入包中，体积增大约三分之一）`
  for (const f of files) {
    const bad = badPath(f.path)
    if (bad !== null) return bad
  }
  return files.some((f) => f.path === 'index.html') ? null : NO_INDEX
}
