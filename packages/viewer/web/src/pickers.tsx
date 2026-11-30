// What an input names, picked rather than typed (`ActionInput.pick`). In the library, from its tree,
// read a folder at a time as it opens: a folder; a place, a folder and a name; items, a check on each.
// On this machine, a file or folder by the system's panel in the app, typed in a browser.
import type { Block, InputPick, Link, RowPlace } from '@pneuma-base/kernel'
import { Check, ChevronRight, CornerDownRight, File, Folder, FolderOpen, FolderPlus, Package, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { api } from './api'
import { IN_SHELL, IN_TRAY, pickInShell } from './shell'
import { tr } from './tr'

export type LibraryPick = Extract<InputPick, 'folder' | 'place' | 'item'>
export const isLibraryPick = (pick: InputPick | undefined): pick is LibraryPick => pick === 'folder' || pick === 'place' || pick === 'item'
export const isLocalPick = (pick: InputPick | undefined): pick is 'local-folder' | 'local-file' => pick === 'local-folder' || pick === 'local-file'

/** A `multiple` input's values: its lines, trimmed, empty ones left out. */
export const lines = (text: string) => text.split('\n').map((l) => l.trim()).filter((l) => l !== '')

export const baseName = (path: string) => path.slice(path.lastIndexOf('/') + 1)
const dirName = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '')
const joined = (dir: string, name: string) => (dir === '' ? name : `${dir}/${name}`)
/** The folders from the root down to `dir`, both included. */
const downTo = (dir: string): string[] => (dir === '' ? [''] : ['', ...dir.split('/').map((_, i, parts) => parts.slice(0, i + 1).join('/'))])

/** A place in a folder: a folder, open (items registered in it) or closed, or an item, a file or a bundle. */
type Entry = { path: string; name: string; kind: RowPlace['kind'] }
/** A folder's places as far as they are read, and the link to the next page of them. */
type Level = { entries: Entry[]; next: Link | null; state: 'reading' | 'read' | 'failed' }

const isFolder = (kind: RowPlace['kind']) => kind === 'open' || kind === 'closed'
const byKindThenName = (a: Entry, b: Entry) => Number(isFolder(b.kind)) - Number(isFolder(a.kind)) || a.name.localeCompare(b.name)

const flat = (blocks: readonly Block[]): Block[] => blocks.flatMap((b) => (b.kind === 'section' ? flat(b.blocks) : [b]))

/** A page of the files view: the places its table lists, and the next page. */
async function readPage(view: string, params: Record<string, string>): Promise<{ entries: Entry[]; next: Link | null }> {
  const result = await api.view({ view, params })
  if (result.outcome !== 'shown') throw new Error(result.outcome)
  const table = flat(result.blocks).find((b): b is Extract<Block, { kind: 'table' }> => b.kind === 'table')
  const entries = (table?.rows ?? []).flatMap((row) => (row.place ? [{ path: row.place.path, name: baseName(row.place.path), kind: row.place.kind }] : []))
  return { entries, next: table?.page?.next ?? null }
}

/** The library's folders as they are read: each once, on first need, then a page more on demand. */
function useLevels() {
  const [levels, setLevels] = useState<ReadonlyMap<string, Level>>(new Map())
  const [root, setRoot] = useState<string | null>(null)
  const asked = useRef(new Set<string>())
  useEffect(() => {
    api.state().then(
      (state) => setRoot(state.library?.root.split('/').filter(Boolean).at(-1) ?? null),
      () => undefined,
    )
  }, [])
  const put = (dir: string, level: Level) => setLevels((all) => new Map(all).set(dir, level))
  const read = useCallback((dir: string) => {
    if (asked.current.has(dir)) return
    asked.current.add(dir)
    put(dir, { entries: [], next: null, state: 'reading' })
    readPage('files', dir === '' ? {} : { dir }).then(
      (page) => put(dir, { entries: page.entries, next: page.next, state: 'read' }),
      () => put(dir, { entries: [], next: null, state: 'failed' }),
    )
  }, [])
  const more = (dir: string) => {
    const level = levels.get(dir)
    if (!level?.next) return
    const { next } = level
    put(dir, { ...level, next: null, state: 'reading' })
    readPage(next.view, next.params).then(
      (page) => setLevels((all) => new Map(all).set(dir, { entries: [...(all.get(dir)?.entries ?? []), ...page.entries], next: page.next, state: 'read' })),
      () => setLevels((all) => new Map(all).set(dir, { ...(all.get(dir) ?? level), state: 'failed' })),
    )
  }
  return { levels, root, read, more }
}

/** A line of the tree: a place at its depth, or what its folder says below its places. */
type Row = { entry: Entry; depth: number; parent: string | null } | { note: 'reading' | 'failed' | 'more' | 'empty'; dir: string; depth: number }

/**
 * The library as a tree to pick from. `folder`: the folder chosen is the value, the library's root
 * `''`. `place`: a folder and a name under it. `item`: any place, with a check; a folder opens on a
 * click and is checked by its check. Folders read as they open; a page more on 加载更多. A folder made
 * here is a name only, until what the action does puts something in it. One row is in the Tab order;
 * ↑ ↓ move, → opens or steps in, ← closes or steps out, Enter or Space choose, a letter goes to the next
 * row it starts.
 */
export function LibraryPicker({ id, label, pick, multiple, value, onChange }: { id: string; label: string; pick: LibraryPick; multiple: boolean; value: string; onChange(value: string): void }) {
  const { levels, root, read, more } = useLevels()
  const checked = pick === 'item' ? (multiple ? lines(value) : value.trim() === '' ? [] : [value.trim()]) : []
  const folder = pick === 'folder' ? value.replace(/\/+$/, '') : pick === 'place' ? dirName(value) : null
  const name = pick === 'place' ? baseName(value) : ''
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set(folder !== null ? downTo(folder) : ['', ...checked.flatMap((p) => downTo(dirName(p)))]))
  const [made, setMade] = useState<Entry[]>([])
  const [making, setMaking] = useState(false)
  const [cursor, setCursor] = useState<string | null>(null)
  const items = useRef(new Map<string, HTMLLIElement>())
  const tree = useRef<HTMLUListElement | null>(null)
  const typed = useRef({ text: '', at: 0 })
  const settled = useRef(false)

  const isMade = (path: string) => made.some((m) => m.path === path)
  useEffect(() => {
    for (const dir of open) if (!made.some((m) => m.path === dir)) read(dir)
  }, [open, read, made])

  const inside = (dir: string): Entry[] => {
    const level = levels.get(dir)
    const here = [...(level?.entries ?? []), ...made.filter((m) => dirName(m.path) === dir && !level?.entries.some((e) => e.path === m.path))]
    return (pick === 'item' ? here : here.filter((e) => isFolder(e.kind))).sort(byKindThenName)
  }
  const rowsIn = (dir: string, depth: number): Row[] => {
    if (isMade(dir)) return []
    const level = levels.get(dir)
    const entries = inside(dir)
    const rows: Row[] = entries.flatMap((entry) => [{ entry, depth, parent: dir }, ...(isFolder(entry.kind) && open.has(entry.path) ? rowsIn(entry.path, depth + 1) : [])])
    const note = !level || level.state === 'reading' ? 'reading' : level.state === 'failed' ? 'failed' : level.next ? 'more' : entries.length === 0 ? 'empty' : null
    return note === null ? rows : [...rows, { note, dir, depth }]
  }
  const top: Entry = { path: '', name: root ?? tr`资料库`, kind: 'open' }
  const rows: Row[] = [{ entry: top, depth: 1, parent: null }, ...(open.has('') ? rowsIn('', 2) : [])]
  const places = rows.flatMap((r) => ('entry' in r ? [r] : []))

  const isChosen = (entry: Entry) => (pick === 'item' ? checked.includes(entry.path) : entry.path === folder)
  const roving = places.find((r) => r.entry.path === cursor)?.entry.path ?? places.find((r) => isChosen(r.entry))?.entry.path ?? ''
  // The row chosen when the form opened shows once its folder is read: the focus, if it is in the tree, goes to it.
  const first = places.find((r) => isChosen(r.entry))?.entry.path
  useEffect(() => {
    if (settled.current || first === undefined) return
    settled.current = true
    const row = items.current.get(first)
    if (row && tree.current?.contains(document.activeElement) && document.activeElement !== row) {
      setCursor(first)
      row.focus()
      row.scrollIntoView({ block: 'nearest' })
    }
  }, [first])

  const setOpenOne = (path: string, to: boolean) =>
    setOpen((all) => {
      const next = new Set(all)
      if (to) next.add(path)
      else next.delete(path)
      return next
    })
  const check = (entry: Entry) => {
    if (entry.path === '') return
    if (!multiple) return onChange(checked[0] === entry.path ? '' : entry.path)
    onChange((checked.includes(entry.path) ? checked.filter((p) => p !== entry.path) : [...checked, entry.path]).join('\n'))
  }
  const choose = (entry: Entry) => {
    if (pick === 'item') return isFolder(entry.kind) && entry.path !== '' ? setOpenOne(entry.path, !open.has(entry.path)) : check(entry)
    setOpenOne(entry.path, true)
    onChange(pick === 'folder' ? entry.path : joined(entry.path, name))
  }
  const focus = (path: string | undefined) => {
    if (path === undefined) return
    setCursor(path)
    items.current.get(path)?.focus()
  }

  const onKeyDown = (e: KeyboardEvent<HTMLUListElement>) => {
    const at = places.findIndex((r) => r.entry.path === (e.target as HTMLElement).dataset.path)
    const here = places[at]
    if (!here) return
    const { entry } = here
    const folderOpen = isFolder(entry.kind) && open.has(entry.path)
    switch (e.key) {
      case 'ArrowDown':
        focus(places[Math.min(places.length - 1, at + 1)]?.entry.path)
        break
      case 'ArrowUp':
        focus(places[Math.max(0, at - 1)]?.entry.path)
        break
      case 'Home':
        focus(places[0]?.entry.path)
        break
      case 'End':
        focus(places.at(-1)?.entry.path)
        break
      case 'ArrowRight':
        if (folderOpen) focus(places[at + 1]?.parent === entry.path ? places[at + 1]?.entry.path : undefined)
        else if (isFolder(entry.kind)) setOpenOne(entry.path, true)
        break
      case 'ArrowLeft':
        if (folderOpen && entry.path !== '') setOpenOne(entry.path, false)
        else if (here.parent !== null) focus(here.parent)
        break
      case 'Enter':
      case ' ':
        if (pick === 'item' && e.key === ' ') check(entry)
        else choose(entry)
        break
      default: {
        if (e.key.length !== 1 || e.metaKey || e.ctrlKey || e.altKey) return
        const now = Date.now()
        typed.current = { text: now - typed.current.at < 700 ? typed.current.text + e.key.toLowerCase() : e.key.toLowerCase(), at: now }
        const after = [...places.slice(at + 1), ...places.slice(0, at + 1)]
        const starts = (r: (typeof places)[number]) => r.entry.name.toLowerCase().startsWith(typed.current.text)
        focus((typed.current.text.length > 1 && starts(here) ? here : after.find(starts))?.entry.path)
      }
    }
    e.preventDefault()
  }

  const where = folder ?? ''
  const madeFolder = (title: string) => {
    const word = title.trim()
    setMaking(false)
    if (word === '' || word.includes('/')) return
    const path = joined(where, word)
    if (!inside(where).some((e) => e.path === path)) setMade((all) => [...all, { path, name: word, kind: 'closed' }])
    setOpenOne(where, true)
    onChange(pick === 'folder' ? path : joined(path, name))
    setCursor(path)
    requestAnimationFrame(() => items.current.get(path)?.focus())
  }

  const iconOf = (entry: Entry) => {
    if (isFolder(entry.kind)) return open.has(entry.path) ? FolderOpen : Folder
    return entry.kind === 'bundle' ? Package : File
  }
  const row = (r: Row) => {
    if (!('entry' in r)) {
      return (
        <li key={`${r.dir}\u0000${r.note}`} className="picker-note" role="none" style={{ paddingInlineStart: `${r.depth * 16}px` }}>
          {r.note === 'more' ? (
            <button type="button" className="btn btn-quiet picker-more" onClick={() => more(r.dir)}>
              {tr`加载更多`}
            </button>
          ) : r.note === 'reading' ? (
            tr`读取中…`
          ) : r.note === 'failed' ? (
            tr`无法读取此文件夹`
          ) : pick === 'item' ? (
            tr`空文件夹`
          ) : (
            tr`没有子文件夹`
          )}
        </li>
      )
    }
    const { entry, depth } = r
    // A folder made here holds nothing yet: no arrow to open it.
    const branch = isFolder(entry.kind) && !isMade(entry.path)
    const isOpen = branch && open.has(entry.path)
    const chosen = isChosen(entry)
    const Icon = iconOf(entry)
    return (
      <li
        key={entry.path || '\u0000root'}
        ref={(el) => {
          if (el) items.current.set(entry.path, el)
          else items.current.delete(entry.path)
        }}
        role="treeitem"
        className="tree-item"
        aria-level={depth}
        aria-expanded={branch ? isOpen : undefined}
        aria-selected={chosen}
        data-path={entry.path}
        tabIndex={entry.path === roving ? 0 : -1}
        onFocus={(e) => e.target === e.currentTarget && setCursor(entry.path)}
      >
        <div className="tree-row" style={{ paddingInlineStart: `${(depth - 1) * 16 + 4}px` }} onClick={() => choose(entry)}>
          <span
            className="tree-chev"
            data-open={isOpen || undefined}
            onClick={
              branch && entry.path !== ''
                ? (e) => {
                    e.stopPropagation()
                    setOpenOne(entry.path, !isOpen)
                  }
                : undefined
            }
          >
            {branch && entry.path !== '' ? <ChevronRight strokeWidth={2} aria-hidden /> : null}
          </span>
          <Icon className="tree-icon" strokeWidth={1.75} aria-hidden />
          <span className="tree-label">{entry.name}</span>
          {pick === 'item' && entry.path !== '' ? (
            <span
              className="picker-check"
              data-on={chosen || undefined}
              onClick={(e) => {
                e.stopPropagation()
                check(entry)
              }}
            >
              {chosen ? <Check strokeWidth={2.5} aria-hidden /> : null}
            </span>
          ) : chosen ? (
            <Check className="picker-mark" strokeWidth={2.5} aria-hidden />
          ) : null}
        </div>
      </li>
    )
  }

  return (
    <div className="picker">
      {pick === 'item' && multiple ? (
        <div className="picker-chips" aria-live="polite">
          {checked.length === 0 ? <span className="picker-none">{tr`未选择`}</span> : null}
          {checked.map((path) => (
            <span key={path} className="picker-chip" data-tip={path}>
              {baseName(path)}
              <button type="button" aria-label={tr`移除 ${baseName(path)}`} onClick={() => onChange(checked.filter((p) => p !== path).join('\n'))}>
                <X strokeWidth={2} aria-hidden />
              </button>
            </span>
          ))}
        </div>
      ) : null}
      <div className="picker-box">
        <ul ref={tree} id={id} role="tree" aria-label={label} aria-multiselectable={(pick === 'item' && multiple) || undefined} className="tree picker-tree" onKeyDown={onKeyDown}>
          {rows.map(row)}
        </ul>
        {pick !== 'item' ? (
          making ? (
            <input
              className="field picker-new"
              autoFocus
              aria-label={tr`新文件夹名称`}
              placeholder={tr`在 ${where === '' ? (root ?? tr`资料库`) : where} 中新建文件夹`}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  madeFolder(e.currentTarget.value)
                } else if (e.key === 'Escape') {
                  e.preventDefault()
                  e.stopPropagation()
                  setMaking(false)
                }
              }}
              onBlur={(e) => madeFolder(e.currentTarget.value)}
            />
          ) : (
            <button type="button" className="picker-make" onClick={() => setMaking(true)}>
              <FolderPlus strokeWidth={1.75} aria-hidden />
              {tr`新建文件夹`}
            </button>
          )
        ) : null}
      </div>
      {pick === 'place' ? (
        <div className="picker-name">
          <input className="field" aria-label={tr`名称`} placeholder={tr`名称`} value={name} spellCheck={false} onChange={(e) => onChange(joined(folder ?? '', e.target.value))} />
          <span className="picker-to" data-tip={joined(folder ?? '', name)}>
            <CornerDownRight strokeWidth={1.75} aria-hidden />
            {joined(folder ?? '', name) || '—'}
          </span>
        </div>
      ) : null}
    </div>
  )
}

/** A file or folder of this machine: 选择… opens the system's panel in the app; typed in a browser, or to paste one. */
export function LocalPath({ id, pick, value, placeholder, invalid, describedBy, onChange }: { id: string; pick: 'local-folder' | 'local-file'; value: string; placeholder: string | null; invalid: boolean; describedBy: string | undefined; onChange(value: string): void }) {
  const panel = IN_SHELL && !IN_TRAY
  const chooseOne = async () => {
    const path = await pickInShell(pick === 'local-folder')
    if (path) onChange(path)
  }
  return (
    <div className="local-path">
      <input
        id={id}
        className="field"
        value={value}
        spellCheck={false}
        placeholder={panel ? (pick === 'local-folder' ? tr`未选择文件夹` : tr`未选择文件`) : (placeholder ?? undefined)}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        onChange={(e) => onChange(e.target.value)}
      />
      {panel ? (
        <button type="button" className="btn" onClick={() => void chooseOne()}>
          {pick === 'local-folder' ? tr`选择文件夹…` : tr`选择文件…`}
        </button>
      ) : null}
    </div>
  )
}
