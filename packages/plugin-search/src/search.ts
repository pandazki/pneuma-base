// Keeping the index up to date with the registered items, and answering find from it.
import { posix } from 'node:path'
import { mayRead, searchTerms, sentences, SENTENCE_HITS, type FindRequest, type LibraryPath, type PluginContext, type PluginFindAnswer, type PluginHit } from '@pneuma-base/kernel'
import { currentEmbedding } from './config.js'
import { embeddingFor, KEY_SECRET, movedKey, type Embedding } from './embed.js'
import { READS, readPending, type Budget } from './reader.js'
import { fold, noticeChanges } from './registry.js'
import { SearchIndex, type ChunkRow, type Ranked } from './store.js'
import { firstLine, snippet } from './text.js'
import { tr } from './tr.js'

/** How many items find gives at most; start, which matches a sentence's words, gives the kernel's SENTENCE_HITS. */
const FIND_HITS = 20
const EMBED_BATCH = 32
/** Reciprocal rank fusion's constant: how much the first few places count over the rest. */
const FUSION_K = 60

/**
 * Brings the index up to the registered items: the facts folded, what changed since the kept mark
 * made pending, and the pending items read while `budget` lasts.
 */
export async function refresh(index: SearchIndex, ctx: PluginContext, budget: Budget = { files: READS }): Promise<void> {
  await fold(ctx, index)
  await noticeChanges(ctx)
  await readPending(ctx, index, budget)
}

/**
 * Gives every piece a vector of this embedding, in batches; what one batch stored stays when a later one
 * fails. `afterBatch` hears how many of how many have one after each batch, and stops it by answering true.
 */
export async function embedMissing(index: SearchIndex, embedding: Embedding, afterBatch?: (done: number, total: number) => boolean): Promise<void> {
  index.keepVectorsOf(embedding.id)
  const missing = index.unembedded(embedding.id)
  for (let i = 0; i < missing.length; i += EMBED_BATCH) {
    const batch = missing.slice(i, i + EMBED_BATCH)
    const vectors = await embedding.embed(batch.map((m) => m.body))
    index.addVectors(
      embedding.id,
      batch.map((m, j) => ({ hash: m.hash, vector: vectors[j] as Float32Array })),
    )
    if (afterBatch?.(i + batch.length, missing.length) === true) return
  }
}

type Fused = Ranked & { how: 'words' | 'meaning' }

/**
 * One ranking from the ranking by words and the ranking by meaning: reciprocal rank fusion, so an
 * item high in both comes first. An item found by words is shown by its words. Ties: words first,
 * then by path.
 */
function fuse(words: readonly Ranked[], meaning: readonly Ranked[]): Fused[] {
  const scored = new Map<LibraryPath, Fused & { score: number }>()
  words.forEach((r, i) => scored.set(r.path, { ...r, how: 'words', score: 1 / (FUSION_K + i + 1) }))
  meaning.forEach((r, i) => {
    const known = scored.get(r.path)
    if (known) known.score += 1 / (FUSION_K + i + 1)
    else scored.set(r.path, { ...r, how: 'meaning', score: 1 / (FUSION_K + i + 1) })
  })
  const order = (a: Fused & { score: number }, b: Fused & { score: number }) =>
    b.score - a.score || (a.how === b.how ? 0 : a.how === 'words' ? -1 : 1) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
  return [...scored.values()].sort(order).map(({ path, chunk, how }) => ({ path, chunk, how }))
}

/** A hit with the words around the match, or by meaning its first line; for an item the caller may not read, only its name. */
function hitOf(found: Fused, row: ChunkRow, terms: readonly string[], readable: boolean): PluginHit {
  if (!readable) return { path: row.path, title: posix.basename(row.path), group: null, detail: null }
  const said =
    found.how === 'words'
      ? row.inner ? tr`${row.inner}：${snippet(row.body, terms)}` : tr`全文：${snippet(row.body, terms)}`
      : row.inner ? tr`语义：${row.inner} · ${firstLine(row.body)}` : tr`语义：${firstLine(row.body)}`
  const detail = row.truncated ? tr`${said}（仅索引前 1 MB）` : said
  return { path: row.path, title: posix.basename(row.path), group: null, detail }
}

/** The text's vector, once every piece has one of the same embedding; throws when the embedding fails. */
async function queryVector(index: SearchIndex, embedding: Embedding, text: string): Promise<Float32Array | null> {
  const [vector] = await embedding.embed([text])
  await embedMissing(index, embedding)
  return vector ?? null
}

export const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/**
 * Brings the index up to date, then finds by the text's words (bm25) and, with an embedding set, by
 * its meaning. An embedding that fails costs only the hits by meaning; its failure is a problem.
 * A request with filters gets nothing: they belong to another plugin's vocabulary.
 */
export async function findHits(req: FindRequest, ctx: PluginContext): Promise<PluginFindAnswer> {
  const text = req.text?.trim() ?? ''
  if (text === '' || Object.keys(req.filters).length > 0) return []
  const config = await currentEmbedding(ctx)
  const index = SearchIndex.open(ctx.cacheDir, ctx.now)
  try {
    await refresh(index, ctx)
    const problems: string[] = []
    let query: { embedder: string; vector: Float32Array } | null = null
    if (config === null) index.keepVectorsOf(null)
    else {
      const key = await ctx.secrets.get(KEY_SECRET)
      const embedding = embeddingFor(config, key)
      try {
        const vector = await queryVector(index, embedding, text)
        if (vector) query = { embedder: embedding.id, vector }
      } catch (error) {
        const moved = movedKey(config, key !== null)
        problems.push(moved === null ? tr`语义检索失败，仅进行了全文检索：${messageOf(error)}` : sentences(tr`语义检索失败，仅进行了全文检索：${messageOf(error)}。`, moved))
      }
    }
    const terms = searchTerms(text, 'words')
    const limit = req.match === 'words' ? SENTENCE_HITS : FIND_HITS
    // One snapshot, so a find writing the index at the same time cannot take the pieces away between the ranking and the reading.
    const { fused, rows } = index.snapshot(() => {
      const meaning = query ? index.nearest(query.embedder, query.vector, req.includeArchived, SENTENCE_HITS) : []
      const fused = fuse(index.matchWords(terms, req.includeArchived), meaning)
      return { fused, rows: index.chunkRows(fused.slice(0, limit).map((f) => f.chunk)) }
    })
    const hits = fused.slice(0, limit).flatMap((f) => {
      const row = rows.get(f.chunk)
      return row ? [hitOf(f, row, terms, mayRead(ctx, row.path))] : []
    })
    if (req.match === 'terms' && fused.length > limit) {
      hits.push({ path: null, title: tr`另有 ${fused.length - limit} 个条目的全文相关，未列出；请使用更具体的关键词缩小范围`, group: null, detail: null })
    }
    return problems.length === 0 ? hits : { hits, problems }
  } finally {
    index.close()
  }
}
