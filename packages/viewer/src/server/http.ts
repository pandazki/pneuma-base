// What every route of the server answers with, and how it reads a body within a limit.
import type { IncomingMessage, OutgoingHttpHeaders, ServerResponse } from 'node:http'

/** The body is larger than the route takes: answered with 413. */
export class TooLarge extends Error {}

export function sendJson(res: ServerResponse, { status, json }: { status: number; json: unknown }, headers: OutgoingHttpHeaders = {}): void {
  const body = JSON.stringify(json)
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'content-length': Buffer.byteLength(body), ...headers })
  res.end(body)
}

/**
 * The body as text, or TooLarge once it passes `limit` bytes. The rest of an oversized body is read
 * and dropped, so the client gets the answer instead of a reset connection.
 */
export function readBody(req: IncomingMessage, limit: number): Promise<string> {
  return new Promise((resolve, reject) => {
    if (Number(req.headers['content-length']) > limit) {
      req.resume()
      return reject(new TooLarge(`body is larger than ${limit} bytes`))
    }
    const chunks: Buffer[] = []
    let size = 0
    let over = false
    req.on('data', (chunk: Buffer) => {
      if (over) return
      size += chunk.length
      if (size <= limit) return void chunks.push(chunk)
      over = true
      chunks.length = 0
      reject(new TooLarge(`body is larger than ${limit} bytes`))
    })
    req.on('end', () => over || resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

/** The request's media type without its parameters, lower case: `application/json; charset=utf-8` is `application/json`. */
export const mediaType = (req: IncomingMessage): string => (req.headers['content-type'] ?? '').split(';')[0]?.trim().toLowerCase() ?? ''

/** How many bytes the file route asks storage for at a time. */
const CHUNK = 1 << 20

/** The one range of a `Range: bytes=…` header, within a file of `size` bytes; null for none or one the route does not take. */
function rangeOf(header: string | undefined, size: number): { start: number; end: number } | 'unsatisfiable' | null {
  const m = header === undefined ? null : /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (m === null || (m[1] === '' && m[2] === '')) return null
  const [start, end] = m[1] === '' ? [Math.max(0, size - Number(m[2])), size - 1] : [Number(m[1]), m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1)]
  return start > end || start >= size ? 'unsatisfiable' : { start, end }
}

export type StreamFile = { size: number; type: string; token: string; read(offset: number, length: number): Promise<{ data: Uint8Array; token: string } | null> }

/** A file's bytes, a range of them when asked, read a chunk at a time and cut short when the file changes meanwhile. */
export async function sendFile(req: IncomingMessage, res: ServerResponse, file: StreamFile, headers: OutgoingHttpHeaders = {}): Promise<void> {
  const range = rangeOf(req.headers.range, file.size)
  if (range === 'unsatisfiable') {
    res.writeHead(416, { 'content-range': `bytes */${file.size}` })
    return void res.end()
  }
  const { start, end } = range ?? { start: 0, end: file.size - 1 }
  res.writeHead(range === null ? 200 : 206, {
    'content-type': file.type,
    'content-length': Math.max(0, end - start + 1),
    'accept-ranges': 'bytes',
    ...(range === null ? {} : { 'content-range': `bytes ${start}-${end}/${file.size}` }),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'content-security-policy': "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'",
    ...headers,
  })
  await finishFile(res, file, start, end)
}

/** Streams the unchanged part of a file. A canvas can wrap the stream without buffering embedded media. */
export async function finishFile(res: ServerResponse, file: StreamFile, start: number, end: number, suffix?: string): Promise<void> {
  for (let at = start; at <= end && !res.destroyed; ) {
    const chunk = await file.read(at, Math.min(CHUNK, end - at + 1))
    // Gone or changed since the first read: the bytes sent so far are of another version, so the response is cut short.
    if (chunk === null || chunk.token !== file.token || chunk.data.length === 0) return void res.destroy()
    if (!res.write(chunk.data)) await new Promise<void>(resolve => {
      const done = () => { res.off('drain', done); res.off('close', done); resolve() }
      res.once('drain', done)
      res.once('close', done)
    })
    at += chunk.data.length
  }
  res.end(suffix)
}
