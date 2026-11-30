// The page's head: where a page of folders stands, the view's filters, the look and the sort of a
// page of files, the page's head actions and the views that share its entry of the navigation.
import type { Action, Block, Crumb, FilterOption, Link, ListedView, SortKey, ViewDecl } from '@pneuma-base/kernel'
import { ArrowDown, ArrowUp, ArrowUpDown, Check, ChevronDown, ChevronLeft, ChevronRight, LayoutGrid, List, Search } from 'lucide-react'
import { useEffect, useState } from 'react'
import { ActionBar, useActionKeys } from './actions'
import { sortAfter } from './blocks'
import { Choice, Menu } from './controls'
import { ViewIcon } from './icons'
import type { FileLook } from './prefs'
import { tr } from './tr'

/**
 * Where a page of folders stands: back and forward, as ⌘[ and ⌘] do, then each folder from the root,
 * the last being this one, the page's title.
 */
export function PathBar({ trail, onGo }: { trail: Crumb[]; onGo(link: Link): void }) {
  const nav = (window as unknown as { navigation?: { canGoBack?: boolean; canGoForward?: boolean } }).navigation
  const last = trail.length - 1
  return (
    <nav className="path-bar" aria-label={tr`位置`}>
      <span className="path-steps">
        <button type="button" className="icon-btn" aria-label={tr`后退`} data-tip={tr`后退 ⌘[`} disabled={nav?.canGoBack === false} onClick={() => window.history.back()}>
          <ChevronLeft strokeWidth={2} aria-hidden />
        </button>
        <button type="button" className="icon-btn" aria-label={tr`前进`} data-tip={tr`前进 ⌘]`} disabled={nav?.canGoForward === false} onClick={() => window.history.forward()}>
          <ChevronRight strokeWidth={2} aria-hidden />
        </button>
      </span>
      <ol className="path-crumbs">
        {trail.map((c, i) =>
          i === last ? (
            <li key={i}>
              <h1 aria-current="page">{c.label}</h1>
            </li>
          ) : (
            <li key={i}>
              <button type="button" className="path-crumb" onClick={() => onGo(c.link)}>
                {c.label}
              </button>
              <ChevronRight className="path-sep" strokeWidth={2} aria-hidden />
            </li>
          ),
        )}
      </ol>
    </nav>
  )
}

const SORT_LABELS: Record<SortKey, string> = { name: tr`名称`, modified: tr`修改时间`, kind: tr`类型`, size: tr`大小` }

/** A page of files: list or icons (⌘1, ⌘2), and the sort, as a small menu whose current key, chosen again, turns it round. */
export function LookTools({ look, sorted, onLook, onSort }: { look: FileLook['look']; sorted: { by: SortKey; desc: boolean } | undefined; onLook(look: FileLook['look']): void; onSort(sort: string): void }) {
  const looks = [
    { value: 'list' as const, label: tr`列表`, keys: '⌘1', Icon: List },
    { value: 'icons' as const, label: tr`图标`, keys: '⌘2', Icon: LayoutGrid },
  ]
  return (
    <div className="look-tools">
      {sorted ? (
        <Menu
          label={tr`排序`}
          entries={(Object.keys(SORT_LABELS) as SortKey[]).map((key) => ({
            label: SORT_LABELS[key],
            icon: sorted.by === key ? sorted.desc ? <ArrowDown strokeWidth={2} /> : <ArrowUp strokeWidth={2} /> : <span className="menu-blank" />,
            onSelect: () => onSort(sortAfter(sorted, key)),
          }))}
          trigger={({ ref, open, toggle, onKeyDown }) => (
            <button ref={ref} type="button" className="icon-btn" aria-haspopup="menu" aria-expanded={open} aria-label={tr`排序：${SORT_LABELS[sorted.by]}`} data-tip={tr`排序：${SORT_LABELS[sorted.by]}`} onClick={toggle} onKeyDown={onKeyDown}>
              <ArrowUpDown strokeWidth={2} aria-hidden />
            </button>
          )}
        />
      ) : null}
      <div className="look-switch" role="radiogroup" aria-label={tr`显示方式`}>
        {looks.map(({ value, label, keys, Icon }) => (
          <button key={value} type="button" role="radio" className="icon-btn" aria-checked={look === value} aria-label={label} data-tip={`${label} ${keys}`} aria-keyshortcuts={value === 'list' ? 'Meta+1' : 'Meta+2'} onClick={() => onLook(value)}>
            <Icon strokeWidth={2} aria-hidden />
          </button>
        ))}
      </div>
    </div>
  )
}

/** A filter of many options as one button: the option in effect, and a menu of all of them with their counts. */
function FilterMenu({ label, options, value, onChange }: { label: string; options: FilterOption[]; value: string; onChange(value: string): void }) {
  const current = options.find((o) => o.value === value) ?? options[0]
  return (
    <Menu
      label={label}
      entries={options.map((o) => ({ label: o.label, icon: o.value === value ? <Check strokeWidth={2} /> : <span className="menu-blank" />, keys: o.count === undefined ? undefined : String(o.count), onSelect: () => onChange(o.value) }))}
      trigger={({ ref, open, toggle, onKeyDown }) => (
        <button ref={ref} type="button" className="btn btn-quiet filter-menu" aria-haspopup="menu" aria-expanded={open} aria-label={tr`${label}：${current?.label ?? ''}`} onClick={toggle} onKeyDown={onKeyDown}>
          {current?.label}
          <ChevronDown strokeWidth={2} aria-hidden />
        </button>
      )}
    />
  )
}

function FilterSearch({ label, value, onChange }: { label: string; value: string; onChange(value: string): void }) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  return (
    <form className="filter-search" role="search" aria-label={label} onSubmit={(event) => {
      event.preventDefault()
      onChange(draft.trim())
    }}>
      <button type="submit" className="icon-btn" aria-label={label}><Search aria-hidden /></button>
      <input type="search" aria-label={label} placeholder={label} value={draft} onChange={(event) => {
        const text = event.currentTarget.value
        setDraft(text)
        if (!text && value) onChange('')
      }} />
    </form>
  )
}

/**
 * The view's filters, each with the options the answer saw, with their counts, when it gave them. An
 * option counted 0 is left out unless it is the one in effect; a filter left with one option or none
 * has nothing to choose and is left out. Their labels are for screen readers: the options say it.
 */
export function Filters({ decl, answered, params, onChange }: { decl: ViewDecl | undefined; answered: { name: string; options: FilterOption[] }[] | undefined; params: Record<string, string>; onChange(name: string, value: string): void }) {
  const controls = decl?.filters.map((f) => {
    const value = params[f.name] ?? f.default
    const select = (text: string) => onChange(f.name, text)
    if (f.as === 'search') return <FilterSearch key={f.name} label={f.label} value={value} onChange={select} />
    const options = (answered?.find((a) => a.name === f.name)?.options ?? f.options).filter((o) => o.count !== 0 || o.value === value)
    if (options.length < 2) return null
    return f.as === 'menu'
      ? <FilterMenu key={f.name} label={f.label} options={options} value={value} onChange={select} />
      : <Choice key={f.name} label={f.label} options={options} value={value} onChange={select} />
  })
  return controls?.some(Boolean) ? <div className="filters" role="toolbar" aria-label={tr`筛选`}>{controls}</div> : null
}

/** The views that share one entry of the navigation, as icons at the right of the page's head, the one shown pressed. */
export function ViewSwitch({ entry, current, onSelect }: { entry: ListedView[]; current: string; onSelect(view: string): void }) {
  if (entry.length < 2) return null
  return (
    <nav className="view-switch" aria-label={tr`本组页面`}>
      {entry.map((v) => (
        <button key={v.id} type="button" className="icon-btn" aria-label={v.title} aria-current={v.id === current ? 'page' : undefined} data-tip={v.title} onClick={() => onSelect(v.id)}>
          <ViewIcon name={v.icon} />
        </button>
      ))}
    </nav>
  )
}

/** The actions a page gives for the whole of what it shows: its `head` action blocks, at the top level. */
export const headActions = (blocks: readonly Block[]): Action[] => blocks.flatMap((b) => (b.kind === 'actions' && b.head ? b.actions : []))

/** The page's head actions, with their keys while nothing else has the focus. */
export function HeadActions({ actions }: { actions: Action[] }) {
  useActionKeys(actions)
  return <ActionBar actions={actions} small={false} className="head-actions" />
}
