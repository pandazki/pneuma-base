// Embeddings turn pieces of text into vectors for finding by meaning. Two kinds: `hash`, feature
// hashing with no model, and `http`, an OpenAI-compatible /v1/embeddings the owner configures.
import { createHash } from 'node:crypto'
import { searchTerms, sentences } from '@pneuma-base/kernel'
import { tr } from './tr.js'

/**
 * What the owner sets. An http embedding's key is the plugin's secret `key`, on this machine and never
 * in the library. `keyEnv`: the environment variable an older record names for the key; it is
 * read only to tell the owner the key is the secret.
 */
export type EmbeddingConfig = { kind: 'hash' } | { kind: 'http'; url: string; model: string; keyEnv?: string | null }

/** The secret an http embedding sends as its bearer token, when the owner set it. */
export const KEY_SECRET = 'key'
export const SET_KEY = `pneuma-base secret set search ${KEY_SECRET}`

export interface Embedding {
  /** Vectors made under embeddings with different ids are not compared; changing the embedding makes all vectors anew. */
  readonly id: string
  /** One unit vector per text, in order. Rejects with a message that names what went wrong. */
  embed(texts: readonly string[]): Promise<Float32Array[]>
}

export const HASH_DIMENSIONS = 256
const HTTP_TIMEOUT_MS = 30_000

function unit(v: Float32Array): Float32Array {
  const norm = Math.hypot(...v)
  return norm === 0 ? v : v.map((x) => x / norm)
}

/** FNV-1a over UTF-16 code units: the same feature always lands in the same dimension. */
function fnv1a(text: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0
  return h
}

/**
 * The bag of the text's terms (the kernel's, per line) and of its character pairs within runs of
 * letters, hashed into 256 dimensions, at unit length. Similarity is shared words and character
 * pairs, not meaning; it lets the whole path work without a model. No sign bit: in so few
 * dimensions a colliding feature of the other sign would cancel a shared one.
 */
function hashVector(text: string): Float32Array {
  const v = new Float32Array(HASH_DIMENSIONS)
  const lower = text.toLowerCase()
  const terms = lower.split('\n').flatMap((line) => searchTerms(line, 'words')).map((t) => `w:${t}`)
  const pairs = lower.split(/[\s\p{P}\p{S}]+/u).flatMap((run) => {
    const chars = [...run]
    return chars.slice(1).map((c, i) => `c:${chars[i]}${c}`)
  })
  for (const feature of [...terms, ...pairs]) {
    const at = fnv1a(feature) % HASH_DIMENSIONS
    v[at] = (v[at] as number) + 1
  }
  return unit(v)
}

const hashEmbedding: Embedding = { id: `hash-${HASH_DIMENSIONS}-1`, embed: async (texts) => texts.map(hashVector) }

/** The base address without a trailing slash or /v1, so both `http://host:11434` and `…/v1` work. */
function baseUrl(url: string): string {
  return url.replace(/\/+$/, '').replace(/\/v1$/, '')
}

const errorCode = (error: unknown) => {
  const cause = (error as { cause?: { code?: unknown } }).cause
  return typeof cause?.code === 'string' ? cause.code : error instanceof Error ? error.message : String(error)
}

/** Parses the server's answer at the boundary: one numeric vector per text, all of one length. */
function vectorsOf(body: unknown, count: number): Float32Array[] {
  const data = (body as { data?: unknown } | null)?.data
  if (!Array.isArray(data) || data.length !== count) throw new Error(tr`embedding 服务的响应格式错误：应为 ${count} 个向量`)
  const out: Float32Array[] = new Array(count)
  for (const [position, row] of data.entries()) {
    const { index, embedding } = row as { index?: unknown; embedding?: unknown }
    const at = typeof index === 'number' ? index : position
    if (!Array.isArray(embedding) || embedding.length === 0 || !embedding.every((x) => typeof x === 'number') || at < 0 || at >= count) {
      throw new Error(tr`embedding 服务的响应格式错误：其中一项不是向量`)
    }
    out[at] = unit(Float32Array.from(embedding as number[]))
  }
  if (out.some((v) => v === undefined || v.length !== out[0]?.length)) throw new Error(tr`embedding 服务的响应格式错误：向量缺失或长度不一致`)
  return out
}

/** `key`: the secret sent as the bearer token; null sends none. */
export function httpEmbedding(config: Extract<EmbeddingConfig, { kind: 'http' }>, key: string | null, timeoutMs = HTTP_TIMEOUT_MS): Embedding {
  const base = baseUrl(config.url)
  return {
    id: `http-${createHash('sha256').update(`${base}\n${config.model}`).digest('hex').slice(0, 16)}`,
    async embed(texts) {
      if (texts.length === 0) return []
      let response: Response
      try {
        response = await fetch(`${base}/v1/embeddings`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) },
          body: JSON.stringify({ model: config.model, input: texts }),
          signal: AbortSignal.timeout(timeoutMs),
        })
      } catch (error) {
        if ((error as Error).name === 'TimeoutError') throw new Error(tr`embedding 服务 ${base} 在 ${timeoutMs / 1000} 秒内无响应`, { cause: error })
        throw new Error(tr`无法连接 embedding 服务：${base}（${errorCode(error)}）`, { cause: error })
      }
      if (!response.ok) throw new Error(tr`embedding 服务返回 ${response.status}：${(await response.text().catch(() => '')).slice(0, 200)}`)
      return vectorsOf(await response.json().catch(() => null), texts.length)
    },
  }
}

export function embeddingFor(config: EmbeddingConfig, key: string | null): Embedding {
  return config.kind === 'hash' ? hashEmbedding : httpEmbedding(config, key)
}

/** For a record that named an environment variable for the key while the secret is not set: where the key lives. */
export function movedKey(config: EmbeddingConfig | null, key: boolean): string | null {
  if (key || config?.kind !== 'http' || !config.keyEnv) return null
  return tr`密钥之前取自环境变量 ${config.keyEnv}，现改为保存在此插件的密钥中，不再读取环境变量：用 ${SET_KEY} 设置，值从标准输入读取`
}

/** How the owner reads the embedding; `key`: whether its secret is set on this machine. */
export function embeddingLabel(config: EmbeddingConfig | null, key: boolean): string {
  if (config === null) return tr`未配置 embedding，find 仅进行全文检索`
  if (config.kind === 'hash') return tr`hash：特征哈希，无需模型`
  const { model } = config
  const url = baseUrl(config.url)
  if (key) return tr`http：${model} @ ${url}，密钥已设置`
  const moved = movedKey(config, key)
  return moved === null ? tr`http：${model} @ ${url}` : sentences(tr`http：${model} @ ${url}。`, moved)
}
