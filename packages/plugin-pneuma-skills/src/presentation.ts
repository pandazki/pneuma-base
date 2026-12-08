import { recordedProvenanceForPath, pageOfList, pagingOf, type Action, type Block, type LibraryPath, type Link, type Plugin, type PluginContext, type ViewAnswer } from '@pneuma-base/kernel'
import { publishes } from './publish.js'
import { tr } from './tr.js'
import { galleryItems } from './gallery.js'
import { jsonFile, workAt } from './work-files.js'
import { siteTabs } from './site-tabs.js'
import { isWebcraftSite, record, skillsReference, type WorkManifest } from './work-manifest.js'

const SUFFIX = '.pneuma-skills'
/** The component in ui/ that draws a work's deck, site or gallery. */
const PREVIEW = 'preview.js'
const VIEW = 'pneuma-skills.work'
const CLIENT = 'pneuma-skills.desktop'
const title = 'Pneuma Skills'
const target = (path: LibraryPath, file: string): Link => ({ view: VIEW, target: 'main', params: { path, file } })
const asset = (path: LibraryPath, file: string) => `${path}/content/${file}` as LibraryPath

async function openActions(ctx: PluginContext, path: LibraryPath, work: WorkManifest): Promise<Action[]> {
  const origin = await recordedProvenanceForPath(ctx, path)
  if (origin?.kind !== 'agent-generated') return []
  const source = 'revision:' + JSON.stringify([path, origin.creationId])
  const matches = (namespace: string, id: string) => {
    const refs = origin.references.filter(ref => ref.namespace === namespace)
    return refs.length === 1 && refs[0]?.id === id
  }
  const skills = skillsReference(work)
  if (!matches(skills.namespace, skills.id)) return []
  const open = (client: string, label: string, icon: 'layers' | 'code'): Action => ({
    label, as: 'icon', icon, tone: 'default', inputs: [], confirm: null,
    call: { face: 'owner', command: 'session resume', args: { positional: [], flags: { source: [source], target: [client] } } },
  })
  const actions = [open(CLIENT, tr`在 Pneuma Skills 中继续`, 'layers')]
  if (work.codexThreadId && matches('codex/thread', work.codexThreadId)) actions.push(open('codex-desktop', tr`在 Codex 中打开原对话`, 'code'))
  return actions
}

function metadata(work: WorkManifest) {
  const rows = [
    [tr`模式`, work.mode], [tr`项目`, work.project], [tr`会话`, work.sessionTitle], [tr`内容集`, work.contentSet],
    [tr`创建时间`, work.createdAt], [tr`后端`, work.backend], [tr`任务`, work.handoff?.intent],
    [tr`交接摘要`, work.handoff?.summary], [tr`来源模式`, work.handoff?.sourceMode], [tr`建议文件`, work.handoff?.suggestedFiles?.join('\n')],
    [tr`关键决定`, work.handoff?.keyDecisions?.join('\n')],
  ]
  return rows.flatMap(([label, text]) => label && text ? [{ label, value: { text } }] : [])
}

const media = /\.(?:pdf|md|markdown|a?png|jpe?g|svg|avif|gif|webp|mp4|m4v|mov|webm|mp3|m4a|aac|wav|flac|oga|ogg|aiff?)$/i
const html = /\.html?$/i

/** Manifest order and labels come from Skills, including web sites whose front page is not index.html. */
async function pagesOf(ctx: PluginContext, path: LibraryPath, work: WorkManifest) {
  const prefix = work.contentRoot ? work.contentRoot + '/' : ''
  const files = new Set(work.files.filter(file => file.startsWith(prefix) && html.test(file)))
  if (!files.size) return []
  const manifest = work.files.includes(prefix + 'manifest.json') ? (await jsonFile(ctx, asset(path, prefix + 'manifest.json')))?.data : null
  const entries = record(manifest) ? (work.mode === 'slide' ? manifest.slides : manifest.pages ?? manifest.files) : null
  const pages: { file: string; title: string }[] = []
  if (Array.isArray(entries)) for (const entry of entries) {
    const file = typeof entry === 'string' ? entry : record(entry) ? entry.file ?? entry.path : undefined
    if (typeof file !== 'string' || !files.delete(prefix + file)) continue
    pages.push({ file: prefix + file, title: record(entry) && typeof entry.title === 'string' && entry.title ? entry.title : file })
  }
  const site = work.mode === 'webcraft' || work.mode === 'kami'
  if (pages.length && !site) return pages
  const remaining = [...files].filter(file => {
    const local = file.slice(prefix.length)
    return !site || file === work.entryFile || !/(?:^|\/)(?:_[^/]*|components|partials|templates)(?:\/|$)/i.test(local)
  })
  const index = remaining.find(file => /^index\.html?$/i.test(file.slice(prefix.length)))
  if (index) pages.push({ file: index, title: work.title })
  return pages.concat(remaining.filter(file => file !== index).map(file => ({ file, title: file.slice(prefix.length) })))
}

const picture = (path: LibraryPath, work: WorkManifest) => work.thumbnail ? `${path}/${work.thumbnail}` as LibraryPath : undefined

function firstMedia(work: WorkManifest): string | undefined {
  // Sprite's playback export carries its actual frame timing; individual source frames remain selectable.
  return work.files.find(f => /(?:^|\/)preview\.(?:gif|webp)$/i.test(f))
    ?? work.files.find(f => /\.(?:mp4|webm|mov|pdf|md|markdown)$/i.test(f))
    ?? work.files.find(f => media.test(f))
}

type SavedWork = NonNullable<Awaited<ReturnType<typeof workAt>>>
type PreviewFor = { kind: 'panel' } | { kind: 'work'; file: string | null }
type Page = { file: string; title: string }

/**
 * What ui/preview.js draws, with every word it shows: a deck one slide at a time on a canvas of a fixed
 * size, a site page by page, or a gallery of finished media. Pages are relative to the web root.
 */
type PreviewData =
  | { kind: 'deck'; revision: string; pages: Page[]; canvas: { width: number; height: number; theme?: string; root?: string }; labels: { region: string; pager: string; previous: string; next: string; choose: string; failed: string } }
  | { kind: 'site'; revision: string; pages: Page[]; initial?: string; labels: { region: string; pages: string; failed: string } }
  | { kind: 'gallery'; items: { path: LibraryPath; title: string; poster?: LibraryPath }[]; labels: { region: string; items: string } }

/** How a work is shown: by the plugin's own component, with its data and what it draws in words, or as a block of the page's own. */
type Shown = { data: PreviewData; text: string } | { block: Block }

const listed = (titles: string[]) => titles.join(tr`、`)

async function workShown(ctx: PluginContext, path: LibraryPath, { work, revision }: SavedWork, forView: PreviewFor): Promise<Shown> {
  const selected = forView.kind === 'work' ? forView.file : null
  const primary = work.entryFile
  const pages = await pagesOf(ctx, path, work)
  const drawn = primary && /\.(?:drawio|excalidraw)$/i.test(primary)
  const companion = drawn && primary ? work.files.find(f => (f.startsWith(primary + '.') || f.slice(0, f.lastIndexOf('.')) === primary.slice(0, primary.lastIndexOf('.'))) && /\.(?:svg|png|pdf)$/i.test(f)) : undefined
  const preferredMedia = primary && !drawn ? primary : companion ?? firstMedia(work)
  const galleryMode = ['sprite', 'sticker', 'illustrate', 'remotion', 'clipcraft'].includes(work.mode)
  const hasWebOutput = pages.length > 0 && !galleryMode && (!primary || !preferredMedia)
  const entry = primary && html.test(primary) ? primary : undefined
  if (selected ? html.test(selected) : hasWebOutput || entry) {
    const explicit = selected ?? (pages.length ? null : entry)
    const shown = explicit ? [{ file: explicit, title: pages.find(p => p.file === explicit)?.title ?? explicit }] : pages
    const titles = listed(shown.map(p => p.title))
    const failed = tr`无法打开预览`
    if (work.mode === 'slide') {
      const theme = (work.contentRoot ? work.contentRoot + '/' : '') + 'theme.css'
      const canvas = { width: work.slideWidth ?? 1280, height: work.slideHeight ?? 720, ...(work.contentRoot ? { root: work.contentRoot } : {}), ...(work.files.includes(theme) ? { theme: 'theme.css' } : {}) }
      const labels = { region: tr`作品预览`, pager: tr`分页`, previous: tr`上一页`, next: tr`下一页`, choose: tr`选择页面`, failed }
      return { data: { kind: 'deck', revision, pages: shown, canvas, labels }, text: tr`幻灯片，共 ${shown.length} 页：${titles}` }
    }
    const initial = entry && !selected ? { initial: entry } : {}
    return { data: { kind: 'site', revision, pages: shown, ...initial, labels: { region: tr`作品预览`, pages: tr`网站页面`, failed } }, text: tr`网站，共 ${shown.length} 页：${titles}` }
  }
  if (!selected && (!primary || galleryMode)) {
    const items = await galleryItems(ctx, path, work)
    if (items.length) return { data: { kind: 'gallery', items, labels: { region: tr`素材画廊`, items: tr`素材` } }, text: tr`素材，共 ${items.length} 项：${listed(items.map(i => i.title))}` }
    if (['sprite', 'sticker', 'remotion'].includes(work.mode)) {
      const cover = picture(path, work)
      return { block: cover ? { kind: 'preview', path: cover } : unavailablePreview() }
    }
  }
  const file = selected ?? preferredMedia
  const at = file && (forView.kind === 'work' || media.test(file)) ? asset(path, file) : picture(path, work)
  if (at) return { block: { kind: 'preview', path: at } }
  if (forView.kind === 'work' && primary) return { block: { kind: 'preview', path: asset(path, primary) } }
  const plain = primary ?? work.files.find(f => /\.txt$/i.test(f))
  if (plain && /\.txt$/i.test(plain)) return { block: { kind: 'preview', path: asset(path, plain) } }
  return { block: unavailablePreview() }
}

/** The work as one block: the plugin's component where it draws the work, else the page's own preview or empty state. */
async function workPreview(ctx: PluginContext, path: LibraryPath, found: SavedWork, forView: PreviewFor): Promise<Block> {
  const shown = await workShown(ctx, path, found, forView)
  return 'block' in shown ? shown.block : { kind: 'component', module: PREVIEW, path, data: shown.data, text: shown.text, height: shown.data.kind === 'gallery' ? 320 : 240 }
}

function unavailablePreview(): Block {
  return { kind: 'empty', title: tr`暂无作品预览`, hint: null }
}

function workInfo(work: WorkManifest): Block {
  const blocks: Block[] = []
  if (work.description) blocks.push({ kind: 'text', tone: 'neutral', text: work.description })
  blocks.push({ kind: 'fields', fields: metadata(work) })
  return { kind: 'section', title: tr`作品信息`, collapse: 'closed', blocks, note: null, count: null, actions: [] }
}

async function workView(ctx: PluginContext, params: Record<string, string>, size: number): Promise<ViewAnswer> {
  const resolved = await ctx.tools.resolve(params.path ?? '')
  const path = resolved?.path
  const found = path && !resolved?.bundle ? await workAt(ctx, path) : null
  if (!path || !found) return { title, subtitle: null, blocks: [{ kind: 'empty', title: tr`无法读取作品信息`, hint: params.path ?? null }] }
  const { work } = found
  const selected = params.file && work.files.includes(params.file) ? params.file : null
  const blocks: Block[] = [
    { kind: 'actions', head: true, actions: await openActions(ctx, path, work) },
    ...await siteTabs(ctx, path, work, 'main'),
    await workPreview(ctx, path, found, { kind: 'work', file: selected }),
    workInfo(work),
  ]
  if (work.archive) {
    const archive = `${path}/${work.archive.file}` as LibraryPath
    blocks.push({ kind: 'fields', fields: [{ label: tr`全部原始文件（${work.archive.files} 个）`, value: { text: archive, download: archive, icon: 'download', mono: true } }] })
  }
  const list = pageOfList(work.files, params, size)
  blocks.push({ kind: 'section', title: tr`作品文件`, count: work.files.length, collapse: 'closed', note: null, actions: [], blocks: [{
    kind: 'list', items: list.rows.map(file => ({ cell: { text: file, icon: 'file', link: target(path, file) }, note: null, actions: [] })),
    page: pagingOf({ view: VIEW, params, rows: size, shown: list.rows.length, next: list.next, total: work.files.length }),
  }] })
  return { title: work.title, subtitle: selected ?? null, blocks }
}

export const presentation = {
  provenance: [{ schema: 1, namespace: 'pneuma-skills/session', target: 'desktop', label: title, operation: 'resume-exact', idFormat: 'token',
    launch: { kind: 'url', bundle: 'com.pneuma.skills', prefix: 'pneuma://session/' } }],
  views: [{ id: VIEW, title, icon: 'box', nav: false, filters: [] }],
  presents: [{ suffix: SUFFIX, icon: 'box', view: VIEW, webRoot: 'content', async card(path, ctx) {
    const found = await workAt(ctx, path)
    if (!found) return null
    const { work } = found
    const image = picture(path, work)
    // A deck or a site is drawn by its preview; a file of its own, such as its outline, does not stand for it.
    const first = work.mode === 'slide' || isWebcraftSite(work) ? undefined : firstMedia(work)
    // Without a cover of its own (a session that made several works keeps one for none of them), its
    // first page or piece stands for it small, as the system draws it.
    const page = image || first ? undefined : (await pagesOf(ctx, path, work))[0]?.file
    const cover = image ?? (first ? asset(path, first) : page ? asset(path, page) : undefined)
    return { title: work.title, opens: null, shows: image ?? (first ? asset(path, first) : null), picture: cover, about: work.description }
  }, async site(path, ctx) {
    // The work's pages as Pneuma Skills would deploy them, packed into publish/ when it was imported.
    const found = await workAt(ctx, path)
    if (found?.work.publish?.includes('index.html')) return { kind: 'site', dir: 'publish' }
    if (found && !publishes(found.work.mode)) return { kind: 'none', why: tr`${path} 的模式不能发布为网站` }
    return { kind: 'none', why: found && !found.work.files.some(f => html.test(f)) ? tr`${path} 没有网页，不能发布为网站` : tr`${path} 未生成网站文件` }
  }, preview: { web: PREVIEW, mac: 'SkillsDesk.bundle', async data(path, ctx) {
    const found = await workAt(ctx, path)
    const shown = found ? await workShown(ctx, path, found, { kind: 'panel' }) : null
    return shown && 'data' in shown ? shown.data : null
  } } }],
  onView: (req, ctx) => workView(ctx, req.params, req.size ?? 40),
  async onItemView(path, ctx) {
    const found = await workAt(ctx, path)
    if (!found) return null
    return { title: found.work.title, actions: await openActions(ctx, path, found.work), blocks: [
      ...await siteTabs(ctx, path, found.work, 'panel'),
      await workPreview(ctx, path, found, { kind: 'panel' }),
      workInfo(found.work),
    ] }
  },
  async onInspect(req, ctx) {
    const r = await ctx.tools.resolve(req.target)
    const found = r ? await workAt(ctx, r.bundle ?? r.path) : null
    if (!found) return []
    const { work } = found
    const archive = work.archive ? `${r?.bundle ?? r?.path}/${work.archive.file}` : undefined
    return [{ title, body: [work.title, work.description, archive, ...metadata(work).map(f => f.label + ' · ' + f.value.text)].filter(Boolean).join('\n'), data: work }]
  },
  async onWorkContext(subject, ctx) {
    if (subject.kind !== 'item' || subject.at) return null
    const found = await workAt(ctx, subject.path)
    if (!found) return null
    return { paths: [subject.path], evidence: [found.work.title, ...(found.work.description ? [found.work.description] : []), ...metadata(found.work).map(f => f.label + ' · ' + f.value.text)] }
  },
} satisfies Partial<Plugin>
