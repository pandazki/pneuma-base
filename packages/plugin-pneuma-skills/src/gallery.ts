import { posix } from 'node:path'
import { isFailure, type LibraryPath, type PluginContext } from '@pneuma-base/kernel'
import { tr } from './tr.js'
import { record, safeAssetPath, type WorkManifest } from './work-manifest.js'

type Asset = { path: string; title: string; poster?: string }
const image = /\.(?:png|apng|jpe?g|gif|webp|avif|svg)$/i
const video = /\.(?:mp4|m4v|mov|webm)$/i
const visual = (name: string) => image.test(name) || video.test(name)
const records = (value: unknown) => Array.isArray(value) ? value.filter(record) : []
const nameOf = (value: unknown, fallback: string) => typeof value === 'string' && value.trim() ? value.trim() : fallback
const basename = (file: string) => posix.basename(file, posix.extname(file))

type AssetOf = (id: unknown) => string | undefined
type Add = (file: string | undefined, title?: string, poster?: string) => void

function spriteAssets(sprite: Record<string, unknown>, asset: AssetOf, add: Add) {
  const motions = records(sprite.motions)
  const byId = new Map(motions.map(motion => [motion.id, motion]))
  const showMotion = (motion: Record<string, unknown>, itemLabel?: string) => {
    if (motion.status !== 'ready') return false
    const formats = record(motion.exports) ? motion.exports : {}
    const label = itemLabel ?? nameOf(motion.label, nameOf(motion.id, ''))
    const file = [motion.webp, motion.gif, formats.webm, formats.mp4, formats.apng, formats.mov].map(asset).find(f => f !== undefined && visual(f))
    const poster = Array.isArray(motion.frames) ? motion.frames.map(asset).find(f => f !== undefined && image.test(f)) : undefined
    if (file) add(file, label, poster)
    else if (poster) add(poster, tr`${label}（首帧）`)
    if (record(motion.variants)) for (const [name, variant] of Object.entries(motion.variants)) {
      if (record(variant)) add(asset(variant.gif), `${label} · ${name}`)
    }
    return !!(file || poster)
  }
  for (const item of records(sprite.items)) {
    const motion = byId.get(item.loop)
    const label = nameOf(item.label, nameOf(item.id, ''))
    if (!motion || !showMotion(motion, label)) add(asset(item.image), label)
  }
  for (const motion of motions) showMotion(motion)
}

function stickerAssets(pack: Record<string, unknown>, ids: Iterable<unknown>, asset: AssetOf, add: Add) {
  const takesBySticker = new Map<string, string[]>()
  for (const id of ids) {
    const match = typeof id === 'string' ? /^(s\d{2,3})-take-(\d+)$/.exec(id) : null
    if (!match?.[1] || typeof id !== 'string' || !asset(id)) continue
    const takes = takesBySticker.get(match[1]) ?? []
    takes.push(id)
    takesBySticker.set(match[1], takes)
  }
  for (const sticker of records(pack.stickers)) {
    const id = nameOf(sticker.id, '')
    if (!id) continue
    const takes = (takesBySticker.get(id) ?? []).sort((a, b) => Number(b.slice(id.length + 6)) - Number(a.slice(id.length + 6)))
    const picked = typeof sticker.take === 'string' && takes.includes(sticker.take) ? sticker.take : takes[0]
    const label = nameOf(sticker.caption, nameOf(sticker.word, id))
    add(asset(picked), label)
    for (const take of takes) if (take !== picked) add(asset(take), `${label} · #${take.slice(id.length + 6)}`)
  }
}

/** Use the same inventory for the detail panel and for choosing which previews stay outside a large originals archive. */
export async function gallerySources(mode: string, files: readonly string[], root: string | undefined, read: (file: string) => Promise<unknown>): Promise<Asset[]> {
  const saved = new Set(files)
  const prefix = root ? root + '/' : ''
  const fileOf = (uri: unknown) => {
    if (typeof uri !== 'string' || !safeAssetPath(uri)) return undefined
    const name = prefix + uri
    return saved.has(name) ? name : undefined
  }
  const manifest = async (name: string) => {
    const file = fileOf(name)
    const data = file ? await read(file) : undefined
    return record(data) ? data : {}
  }
  const selected = new Map<string, Asset>()
  const add = (file: string | undefined, title?: string, poster?: string) => {
    if (file && visual(file) && !selected.has(file)) selected.set(file, { path: file, title: nameOf(title, basename(file)), ...(poster && poster !== file && image.test(poster) ? { poster } : {}) })
  }
  const scoped = files.filter(file => file.startsWith(prefix)).map(file => file.slice(prefix.length))
  const addExports = () => {
    for (const file of scoped) {
      if (!/^(?:out|outputs?|exports?|renders?)\//i.test(file)) continue
      if (/(?:^|\/)(?:frames?|cells?|src|drafts?|tmp)\//i.test(file) || /\/(?:sheet|atlas|contact)(?:[-.]|$)/i.test(file)) continue
      if (/\/(?:frame[-_]?)?\d{3,}\.(?:png|jpe?g)$/i.test(file)) continue
      add(fileOf(file))
    }
  }
  if (mode === 'illustrate') {
    const data = await manifest('manifest.json')
    for (const row of records(data.rows)) for (const item of records(row.items)) add(fileOf(item.file), nameOf(item.title, ''))
  } else if (mode === 'sprite' || mode === 'sticker' || mode === 'clipcraft') {
    const project = await manifest('project.json')
    const assets = new Map(records(project.assets).filter(a => typeof a.id === 'string' && (a.status === undefined || a.status === 'ready')).map(a => [a.id, a]))
    const asset = (id: unknown) => fileOf(assets.get(id)?.uri)
    if (mode === 'sprite') {
      const sprite = record(project.sprite) ? project.sprite : {}
      spriteAssets(sprite, asset, add)
      if (!Array.isArray(sprite.motions)) {
        // Older archives sometimes contain only named outputs, without the Sprite sidecar.
        for (const file of scoped) {
          const match = /^motions\/([^/]+)\/(?:variants\/([^/]+)\/)?(?:preview|loop)\.(?:webp|gif|apng|webm)$/i.exec(file)
          if (!match) continue
          const stem = file.slice(0, file.lastIndexOf('.'))
          const preferred = ['webp', 'gif', 'apng', 'webm'].map(ext => fileOf(stem + '.' + ext)).find(f => f !== undefined)
          add(preferred, match[2] ? `${match[1]} · ${match[2]}` : match[1])
        }
      }
    } else if (mode === 'sticker') {
      const pack = await manifest('pack.json')
      stickerAssets(pack, assets.keys(), asset, add)
    } else {
      addExports()
      const composition = record(project.composition) ? project.composition : {}
      for (const track of records(composition.tracks)) if (track.type === 'video') {
        for (const clip of records(track.clips)) add(asset(clip.assetId), nameOf(assets.get(clip.assetId)?.name, ''))
      }
    }
  } else {
    const data = await manifest('manifest.json')
    if (Array.isArray(data.outputs)) for (const output of data.outputs) {
      if (typeof output === 'string') add(fileOf(output))
      else if (record(output)) add(fileOf(output.file ?? output.path ?? output.uri), nameOf(output.title ?? output.name, ''))
    }
    addExports()
    for (const file of scoped) {
      if (!file.includes('/') && (video.test(file) || /\.(?:apng|gif|webp)$/i.test(file))) add(fileOf(file))
    }
  }
  return [...selected.values()]
}

export async function galleryItems(ctx: PluginContext, path: LibraryPath, work: WorkManifest) {
  const libraryFile = (file: string) => `${path}/content/${file}` as LibraryPath
  const entries = await gallerySources(work.mode, work.files, work.contentRoot, async file => {
    const location = libraryFile(file)
    const limit = 32 * 1024 * 1024
    const first = await ctx.tools.storage.read(location, { length: limit })
    if (isFailure(first) || !first.data?.length || first.size > limit) return undefined
    const chunks = [first.data]
    let offset = first.data.length
    while (offset < first.size) {
      const next = await ctx.tools.storage.read(location, { offset, length: first.size - offset })
      if (isFailure(next) || next.token !== first.token || !next.data?.length) return undefined
      chunks.push(next.data)
      offset += next.data.length
    }
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { return undefined }
  })
  return entries.map(({ path: file, title, poster }) => ({ path: libraryFile(file), title, ...(poster ? { poster: libraryFile(poster) } : {}) }))
}
