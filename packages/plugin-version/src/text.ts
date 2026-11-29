// What agents read: an item's timeline as text and as data. Pure.
import { regionOf, sentences, type Instant } from '@pneuma-base/kernel'
import type { Who } from './facts.js'
import { filesOf, latest, type Item, type Version } from './model.js'
import type { DiskState } from './versions.js'
import { tr } from './tr.js'

export const minute = (at: Instant) => `${at.slice(0, 10)} ${at.slice(11, 16)}Z`
/** Who recorded a version; `owner`: how the owner is named, 所有者 in text, 我 on the pages. */
export const whoText = (by: Who, owner = tr`所有者`) => (by.kind === 'owner' ? owner : by.kind === 'plugin' ? tr`插件 ${by.name}` : by.name)

/** What a version is besides its number and time, one phrase each. */
export function aboutVersion(v: Version, owner?: string): string[] {
  return [
    whoText(v.by, owner),
    ...(v.note ? [tr`「${v.note}」`] : []),
    ...(v.via === 'outside' ? [tr`外部修改`] : []),
    ...(v.same !== null ? [tr`与版本 ${v.same} 相同`] : []),
    ...(v.kept.kind === 'file' ? [] : [tr`${filesOf(v)} 个文件`]),
    tr`内容哈希 ${v.fingerprint.slice(0, 8)}`,
    ...(v.pruned ? [tr`已清除，不可恢复`] : []),
  ]
}

export const archived = (item: Item) => regionOf(item.path) === 'archive'

function stateText(item: Item, state: DiskState): string {
  const last = latest(item)
  if (state === 'missing' || !last) return tr`${item.path} 当前不存在，可恢复任一版本。`
  if (state === 'changed') return tr`当前内容与版本 ${last.n} 不同：已被外部修改，尚未记录，check 时记录为新版本。`
  return tr`当前内容为版本 ${last.n}。`
}

/** How many versions the item has, how many of them are pruned, and whether it is archived. */
function countText(item: Item): string {
  const { path } = item
  const n = item.versions.length
  const pruned = item.versions.filter((v) => v.pruned).length
  if (archived(item)) return pruned > 0 ? tr`${path}（已归档） 已启用版本管理，共 ${n} 个版本（${pruned} 个已清除）。` : tr`${path}（已归档） 已启用版本管理，共 ${n} 个版本。`
  return pruned > 0 ? tr`${path} 已启用版本管理，共 ${n} 个版本（${pruned} 个已清除）。` : tr`${path} 已启用版本管理，共 ${n} 个版本。`
}

/** The timeline, newest first, at most `limit` versions, and how to get an old one back. */
export function timelineText(item: Item, state: DiskState, limit = Infinity): string {
  const shown = item.versions.toReversed().slice(0, limit)
  const earlier = item.versions.length - shown.length
  return [
    sentences(countText(item), stateText(item, state)),
    ...shown.map((v) => [tr`版本 ${v.n}`, minute(v.at), ...aboutVersion(v)].join(' · ')),
    ...(earlier > 0 ? [tr`另有更早的 ${earlier} 个版本，用 version list ${item.path} 查看全部。`] : []),
    archived(item)
      ? tr`导出：version export ${item.path} --version <n> --to <外部路径>；恢复旧版本前，请先执行 unarchive`
      : tr`导出：version export ${item.path} --version <n> --to <外部路径>；恢复：version restore ${item.path} --version <n>`,
  ].join('\n')
}

export function timelineData(item: Item, state: DiskState) {
  return {
    path: item.path,
    state,
    versions: item.versions.map((v) => ({
      n: v.n,
      at: v.at,
      by: whoText(v.by),
      note: v.note,
      via: v.via,
      same: v.same,
      fingerprint: v.fingerprint,
      files: filesOf(v),
      pruned: v.pruned,
    })),
  }
}
