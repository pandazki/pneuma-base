// A short-lived management server mints read-only URLs for one presenter's web root.
// The frame sees its own capability. The management token authenticates only the parent's request.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { posix } from 'node:path'
import { bundleWebRoot, libraryFile, openLibrary } from '@pneuma-base/kernel'
import { tableOf, type Served } from './api.js'
import { finishFile, sendFile, sendJson, type StreamFile } from './http.js'

export const PREVIEW_PATH = '/work-preview/'
const WEB_TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf', '.wasm': 'application/wasm' }
const safePart = (part: string) => part.length > 0 && !part.startsWith('.') && ![...part].some(c => c === '/' || c === '\\' || c < ' ' || c.charCodeAt(0) === 127)
const denied = (res: ServerResponse) => sendJson(res, { status: 404, json: { error: 'preview unavailable' } })
const escaped = (s: string) => s.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;')

async function canvasDocument(res: ServerResponse, file: StreamFile, base: string, theme: string | null, headers: Record<string, string>): Promise<void> {
  const start = await file.read(0, Math.min(file.size, 16_384))
  if (!start || start.token !== file.token) return denied(res)
  // Latin-1 keeps match offsets byte-for-byte, including when the cut falls within a UTF-8 character.
  const headBytes = Buffer.from(start.data)
  const head = headBytes.toString('latin1')
  const full = /<!doctype\s|<html\b/i.test(head)
  const before = full ? /<head\b[^>]*>/i.exec(head) : null
  const opening = before ?? (full ? /<html\b[^>]*>|<!doctype[^>]*>/i.exec(head) : null)
  const cut = opening ? opening.index + opening[0].length : 0
  const css = !full && theme && theme.split('/').every(safePart) ? `<link rel="stylesheet" href="${escaped(theme.split('/').map(encodeURIComponent).join('/'))}">` : ''
  const style = '<style>html,body{width:100%;height:100%;margin:0;padding:0;overflow:hidden}</style>'
  const assets = `<base href="${escaped(base)}">${css}${style}`
  const insert = full ? (before ? assets : '<head>' + assets + '</head>') : '<!doctype html><html><head><meta charset="utf-8">' + assets + '</head><body>'
  res.writeHead(200, { ...headers, 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' })
  res.write(headBytes.subarray(0, cut))
  res.write(insert)
  res.write(headBytes.subarray(cut))
  return finishFile(res, file, headBytes.length, file.size - 1, full ? undefined : '</body></html>')
}

export function previewFiles(served: Served) {
  const secret = randomBytes(32)
  const sign = (payload: string) => createHmac('sha256', secret).update(payload).digest('base64url')
  const rootOf = async (item: string) => {
    const library = await openLibrary(served.dir, await tableOf(served))
    return library && bundleWebRoot(library, item)
  }

  /** The read-only address of the item's web root, ending in a slash; null when the item has none. */
  const base = async (item: string): Promise<string | null> => {
    if (item.length > 4096 || !await rootOf(item)) return null
    const payload = Buffer.from(item).toString('base64url')
    return `${PREVIEW_PATH}${sign(payload)}/${payload}/`
  }

  return {
    base,
    async issue(res: ServerResponse, item: string) {
      const at = await base(item)
      if (at === null) return denied(res)
      sendJson(res, { status: 200, json: { base: at } })
    },
    async serve(req: IncomingMessage, res: ServerResponse, url: URL) {
      const [signature, payload, ...encoded] = url.pathname.slice(PREVIEW_PATH.length).split('/')
      if (req.method !== 'GET' || !signature || !payload || !/^[A-Za-z0-9_-]{43}$/.test(signature) || !/^[A-Za-z0-9_-]{1,8192}$/.test(payload)
        || !timingSafeEqual(Buffer.from(sign(payload)), Buffer.from(signature))) return denied(res)
      let parts: string[]
      try { parts = encoded.map(part => decodeURIComponent(part)) } catch { return denied(res) }
      if (parts.at(-1) === '') parts[parts.length - 1] = 'index.html'
      if (!parts.length || !parts.every(safePart)) return denied(res)
      const root = await rootOf(Buffer.from(payload, 'base64url').toString('utf8'))
      if (!root) return denied(res)
      const file = await libraryFile(served.dir, posix.join(root, ...parts))
      if (!file || file.kind !== 'file') return denied(res)
      const base = `${PREVIEW_PATH}${signature}/${payload}/`
      const scope = `http://${req.headers.host}${base}`
      const headers = {
        'access-control-allow-origin': '*',
        'referrer-policy': 'no-referrer',
        'content-security-policy': `sandbox allow-scripts; default-src 'none'; frame-ancestors 'self'; script-src 'unsafe-inline' ${scope}; style-src 'unsafe-inline' ${scope}; img-src data: blob: ${scope}; font-src data: ${scope}; media-src blob: ${scope}; connect-src ${scope}; base-uri ${scope}; form-action 'none'`,
      }
      const type = WEB_TYPES[posix.extname(file.path).toLowerCase()] ?? file.type
      if (url.searchParams.get('canvas') === '1' && type.startsWith('text/html')) {
        const canvasRoot = url.searchParams.get('root')
        if (canvasRoot && !canvasRoot.split('/').every(safePart)) return denied(res)
        const canvasBase = canvasRoot ? base + canvasRoot.split('/').map(encodeURIComponent).join('/') + '/' : base
        return canvasDocument(res, file, canvasBase, url.searchParams.get('theme'), headers)
      }
      return sendFile(req, res, { ...file, type }, headers)
    },
  }
}
