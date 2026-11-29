// The copies page: every copy, a page of them, with the way back to a new path and dropping them
// all; and what copies are (`COPIES_ABOUT`), which the item panel's list of copies says too.
import { formOf, pagingOf, type Action, type Block, type Cell, type TableRow, type ViewAnswer } from '@pneuma-base/kernel'
import { COPIES_DROP, type copiesPage } from './copies.js'
import { archived } from './model.js'
import { COPIES_VIEW, itemLink, pathCell, restoreAction } from './ui.js'
import { tr } from './tr.js'

const none: Cell = { text: '—', muted: true }

/** What copies are, for someone new to them. */
export const COPIES_ABOUT = tr`条目内容被替换时保存的旧内容。恢复时复制到新路径，当前内容不变。`

/** Every copy, a page of them: whose content it was, where its item is now, with the way back to a new path; and dropping them all, which asks first. */
export function copiesAnswer(listed: Awaited<ReturnType<typeof copiesPage>>, sizes: ReadonlyMap<string, { size: number | null; bundle: boolean }>, params: Record<string, string>, size: number): ViewAnswer {
  const rows: TableRow[] = listed.copies.map((c) => {
    const item = c.current
    const size = sizes.get(c.place)
    return {
      key: `${c.item}/${c.key}`,
      cells: {
        path: item === undefined ? { text: c.item, mono: true, muted: true } : pathCell(item),
        held: { text: c.key.slice(0, 8), mono: true, muted: true, ...(size?.bundle ? { icon: 'package' as const } : {}) },
        size: size?.size === null || size === undefined ? none : { text: tr`${size.size} 字节`, muted: true },
      },
      link: item === undefined ? null : itemLink(item.path),
      actions: item === undefined ? [] : [restoreAction(item.id, item.path, archived(item), c.key)],
    }
  })
  const drop: Action = { label: tr`清除全部历史副本`, tone: 'danger', icon: 'trash-2', confirm: tr`将删除 ${listed.total} 个历史副本，此操作不可撤销。`, ...formOf(COPIES_DROP) }
  const section: Block = {
    kind: 'section',
    title: tr`历史副本`,
    note: null,
    about: COPIES_ABOUT,
    count: listed.total,
    blocks: [
      {
        kind: 'table',
        columns: [{ key: 'path', label: tr`条目` }, { key: 'held', label: tr`历史副本` }, { key: 'size', label: tr`大小` }],
        rows,
        empty: tr`暂无历史副本。条目内容被替换时，旧内容保存在此处。`,
        page: pagingOf({ view: COPIES_VIEW, params, rows: size, shown: rows.length, next: listed.next, total: listed.total }),
      },
    ],
    actions: listed.total > 0 ? [drop] : [],
  }
  return { title: tr`历史副本`, subtitle: null, blocks: [section] }
}
