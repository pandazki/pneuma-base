// What the owner and the UI see of the index: its status, and what it has of one item, from the index
// and the rows. These only read; nothing here builds or changes the index or the rows.
import { formOf, type Action, type Block, type Instant, type ItemSection, type LibraryPath, type OwnerArgs, type PluginContext, type ViewAnswer, type ViewDecl } from '@pneuma-base/kernel'
import { SET_EMBEDDING } from './commands.js'
import { currentEmbedding } from './config.js'
import { embeddingFor, embeddingLabel, KEY_SECRET, type EmbeddingConfig } from './embed.js'
import { counts, PENDING, rowsDescribe, ITEMS, TOKENS, type Observed, type Outcome, type Item } from './registry.js'
import { SearchIndex } from './store.js'
import { tr } from './tr.js'

export const STATUS_VIEW: ViewDecl = { id: 'search.status', title: tr`搜索`, icon: 'search', nav: true, filters: [], with: 'settings' }

/** `pending`: registered items the next find reads; `tooMany`: directory items with more files than one item takes, not indexed. */
type Status = {
  indexed: boolean
  files: number
  textFiles: number
  chunks: number
  pending: number
  tooMany: number
  vectors: number
  builtAt: Instant | null
  embedding: EmbeddingConfig | null
  /** Whether the embedding's secret key is set on this machine. */
  key: boolean
  cacheDir: string
}

const embeddingId = (config: EmbeddingConfig | null) => (config === null ? null : embeddingFor(config, null).id)

export async function statusOf(ctx: PluginContext): Promise<Status> {
  const embedding = await currentEmbedding(ctx)
  const key = (await ctx.secrets.get(KEY_SECRET)) !== null
  const none: Status = { indexed: false, files: 0, textFiles: 0, chunks: 0, ...(await counts(ctx)), vectors: 0, builtAt: null, embedding: embedding, key, cacheDir: ctx.cacheDir }
  const index = SearchIndex.peek(ctx.cacheDir)
  if (index === null) return none
  try {
    return { ...none, indexed: true, ...index.stats(embeddingId(embedding)) }
  } finally {
    index.close()
  }
}

const when = (at: string) => `${at.slice(0, 10)} ${at.slice(11, 16)}Z`
const filesText = (s: Status) => tr`${s.files} 个，其中文本 ${s.textFiles} 个`
const pendingText = (s: Status) => (s.pending === 0 ? tr`无` : tr`${s.pending} 个条目，下次 find 时读取`)
const tooManyText = (s: Status) => tr`${s.tooMany} 个，超过 5000 个文件，不索引`
const vectorsText = (s: Status) => tr`${s.vectors} / ${s.chunks} 个分块`

export function statusText(s: Status): string {
  const label = embeddingLabel(s.embedding, s.key)
  const embedding = s.embedding && s.indexed ? tr`embedding 服务：${label}；${s.vectors} / ${s.chunks} 个分块已有向量` : tr`embedding 服务：${label}`
  if (!s.indexed) return [tr`暂无索引；下次执行 find 或 search rebuild 时建立。`, embedding].join('\n')
  const index =
    s.tooMany > 0
      ? tr`索引：${s.files} 个文件，其中文本 ${s.textFiles} 个，${s.chunks} 个分块；待索引：${pendingText(s)}；过大的目录：${tooManyText(s)}`
      : tr`索引：${s.files} 个文件，其中文本 ${s.textFiles} 个，${s.chunks} 个分块；待索引：${pendingText(s)}`
  return [index, embedding, tr`创建时间 ${when(s.builtAt ?? '')} · 缓存位置 ${s.cacheDir}（删除后可重建）`].join('\n')
}

const owner = (command: string, flags: OwnerArgs['flags'] = {}) => ({ face: 'owner' as const, command, args: { positional: [], flags } })
const action = (label: string, call: Action['call'], inputs: Action['inputs'] = []): Action => ({ label, tone: 'default', confirm: null, inputs, call })
const field = (label: string, text: string, mono = false) => ({ label, value: mono ? { text, mono } : { text } })

/** The form of `search embedding set`, made from its params, filled with the embedding in force. */
function setAction(current: EmbeddingConfig | null): Action {
  const http = current?.kind === 'http' ? current : null
  const values = { kind: current?.kind ?? 'hash', ...(http ? { url: http.url, model: http.model } : {}) }
  const { inputs, call } = formOf(SET_EMBEDDING, { values })
  return action(tr`配置 embedding`, call, inputs)
}

export async function statusView(ctx: PluginContext): Promise<ViewAnswer> {
  const s = await statusOf(ctx)
  const index: Block = {
    kind: 'section',
    title: tr`索引`,
    note: null,
    about: tr`已登记的条目进入索引；索引位于资料库之外的缓存目录（${s.cacheDir}），删除后可重建。`,
    count: null,
    blocks: [
      {
        kind: 'fields',
        // Nothing waiting to be read is the usual state; how many pieces the text was cut into is the index's business.
        fields: s.indexed
          ? [
              field(tr`文件`, filesText(s)),
              ...(s.pending === 0 ? [] : [field(tr`待索引`, pendingText(s))]),
              ...(s.tooMany > 0 ? [field(tr`过大的目录`, tooManyText(s))] : []),
              field(tr`创建时间`, when(s.builtAt ?? '')),
              { label: tr`分块`, value: { text: String(s.chunks), normal: true as const } },
              { label: tr`缓存`, value: { text: s.cacheDir, mono: true, normal: true as const } },
            ]
          : [field(tr`文件`, tr`暂无索引`)],
      },
    ],
    actions: [{ ...action(tr`重建索引`, owner('search rebuild')), as: 'icon', icon: 'refresh-cw' }],
  }
  const meaning: Block = {
    kind: 'section',
    title: tr`语义检索`,
    note: null,
    about: tr`配置 embedding 后，find 才进行语义检索。`,
    count: null,
    blocks: [{ kind: 'fields', fields: [field(tr`embedding 服务`, embeddingLabel(s.embedding, s.key)), ...(s.embedding && s.indexed ? [field(tr`向量`, vectorsText(s))] : [])] }],
    actions: [{ ...setAction(s.embedding), icon: 'pencil', ...(s.embedding ? { as: 'icon' as const } : {}) }, ...(s.embedding ? [{ ...action(tr`清除 embedding 配置`, owner('search embedding clear')), as: 'menu' as const }] : [])],
  }
  return { title: tr`搜索`, subtitle: null, blocks: [index, meaning] }
}

const WHY: Record<string, string> = { elsewhere: tr`内容未下载`, not_a_file: tr`该位置不是文件`, not_a_dir: tr`该位置不是目录`, unreadable: tr`存储无法读取`, noise: tr`已被忽略` }

/** What a read that did not index the item found. */
function unindexed(outcome: Exclude<Outcome, { state: 'read' }>): string {
  if (outcome.state === 'gone') return tr`已缺失，不索引`
  if (outcome.state === 'too_many') return tr`目录内至少 ${outcome.atLeast} 个文件，超过 5000 个，不索引`
  return tr`无法读取（${WHY[outcome.reason] ?? outcome.reason}），不索引`
}

/** What the index has of the item at `path`: whether its text is indexed, in how many pieces, and how many have vectors. */
export async function itemSection(path: LibraryPath, ctx: PluginContext): Promise<ItemSection | null> {
  const { records } = ctx.tools.storage
  const item = (await records.get<Item>(ITEMS, [path])).rows[0]?.value
  const fields = (text: string, meaning: string | null) => ({ title: tr`搜索`, blocks: [{ kind: 'fields' as const, fields: [field(tr`全文`, text), ...(meaning === null ? [] : [field(tr`语义`, meaning)])] }] })
  if (item === undefined) {
    const [at] = await ctx.tools.what([path])
    return at?.kind === 'file' || at?.kind === 'bundle' ? fields(tr`未索引：搜索插件中无此条目的记录`, null) : null
  }
  const embedding = await currentEmbedding(ctx)
  const index = SearchIndex.peek(ctx.cacheDir)
  try {
    const pending = (await records.get(PENDING, [path])).rows.length > 0
    const outcome = (await records.get<Observed>(TOKENS, [path])).rows[0]?.value.outcome
    if (index === null || pending || outcome === undefined || !(await rowsDescribe(ctx, index))) return fields(tr`未读取，下次 find 时读取`, null)
    if (outcome.state !== 'read') return fields(unindexed(outcome), null)
    const texts = index.docsAt(path, embeddingId(embedding)).filter((d) => d.text)
    const chunks = texts.reduce((n, d) => n + d.chunks, 0)
    const vectors = texts.reduce((n, d) => n + d.vectors, 0)
    const cut = texts.some((d) => d.truncated)
    const text = item.bundle
      ? cut ? tr`已索引 ${texts.length} 个文件，${chunks} 个分块，仅索引前 1 MB` : tr`已索引 ${texts.length} 个文件，${chunks} 个分块`
      : texts.length === 0 ? tr`非文本文件，不索引全文`
      : cut ? tr`已索引，${chunks} 个分块，仅索引前 1 MB` : tr`已索引，${chunks} 个分块`
    return fields(text, embedding === null ? tr`未配置 embedding` : tr`${vectors} / ${chunks} 个分块已有向量`)
  } finally {
    index?.close()
  }
}
