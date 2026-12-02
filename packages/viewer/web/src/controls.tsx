// The page's own controls: a segmented choice whose grey pill glides between options, a field that
// lists more options in the page's own menu, key caps, a menu whose highlight glides between items,
// the one tooltip of the page, and keeping something that leaves on screen while it animates out.
import { Check, ChevronDown } from 'lucide-react'
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { tr } from './tr'

type Option = { value: string; label: string; count?: number }

/** Up to this many options show side by side; more go in a field's list. */
const SEGMENTS = 4

type ChoiceProps = { label: string; options: Option[]; value: string; onChange(value: string): void }

/** Options side by side, the checked one on a grey pill that glides to the next. */
export function Segmented({ label, options, value, onChange }: ChoiceProps) {
  const group = useRef<HTMLDivElement | null>(null)
  const pill = useRef<HTMLSpanElement | null>(null)
  const current = Math.max(0, options.findIndex((o) => o.value === value))
  // The pill sits under the checked option: placed without moving the first time, gliding after.
  const placed = useRef(false)
  useLayoutEffect(() => {
    const el = group.current
    const p = pill.current
    if (!el || !p) return
    const place = () => {
      const target = el.querySelectorAll<HTMLButtonElement>('[role=radio]')[current]
      if (!target) return
      if (!placed.current) p.style.transition = 'none'
      p.style.transform = `translate(${target.offsetLeft}px, ${target.offsetTop}px)`
      p.style.width = `${target.offsetWidth}px`
      if (!placed.current) {
        void p.offsetWidth
        p.style.transition = ''
        placed.current = true
      }
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(el)
    return () => observer.disconnect()
  }, [current, options])
  // Arrow keys move the choice, as in a radio group.
  const onKeyDown = (e: KeyboardEvent) => {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
    const to = e.key === 'Home' ? 0 : e.key === 'End' ? options.length - 1 : step === 0 ? -1 : (current + step + options.length) % options.length
    if (to < 0) return
    e.preventDefault()
    onChange(options[to]?.value ?? value)
    group.current?.querySelectorAll<HTMLButtonElement>('[role=radio]')[to]?.focus()
  }
  return (
    <div ref={group} role="radiogroup" aria-label={label} className="segmented" data-glide onKeyDown={onKeyDown}>
      <span ref={pill} className="pill" aria-hidden />
      {options.map((o, i) => (
        <button key={o.value} type="button" role="radio" aria-checked={i === current} tabIndex={i === current ? 0 : -1} onClick={() => onChange(o.value)}>
          {o.label}
          {o.count !== undefined ? <span className="count">{o.count}</span> : null}
        </button>
      ))}
    </div>
  )
}

/** One choice among `options`, side by side when there are few of them. */
export function Choice(props: ChoiceProps) {
  return props.options.length <= SEGMENTS ? <Segmented {...props} /> : <Select {...props} />
}

/** How many options a filtered choice lists at once. */
const LISTED = 20

/**
 * One choice among many: a field that filters them by their labels, ignoring case, over a list of the
 * first matches, one of them chosen. The arrow keys move the choice; Enter submits the form it is in.
 * Nothing matching, nothing is chosen.
 */
export function FilterChoice({ id, label, options, value, onChange, placeholder }: ChoiceProps & { id: string; placeholder?: string }) {
  const [typed, setTyped] = useState('')
  const list = useRef<HTMLUListElement | null>(null)
  const matching = (text: string) => options.filter((o) => o.label.toLowerCase().includes(text.trim().toLowerCase())).slice(0, LISTED)
  const matches = matching(typed)
  const at = matches.findIndex((o) => o.value === value)
  const optionId = (i: number) => `${id}-option-${i}`
  const choose = (i: number) => {
    const o = matches[i]
    if (!o) return
    onChange(o.value)
    list.current?.querySelectorAll('[role=option]')[i]?.scrollIntoView({ block: 'nearest' })
  }
  const onKeyDown = (e: KeyboardEvent) => {
    const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
    if (step === 0) return
    e.preventDefault()
    choose(Math.max(0, Math.min(matches.length - 1, at + step)))
  }
  return (
    <div className="filter-choice">
      <input
        id={id}
        className="field"
        type="text"
        role="combobox"
        aria-expanded="true"
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        aria-activedescendant={at >= 0 ? optionId(at) : undefined}
        autoComplete="off"
        aria-label={label}
        placeholder={placeholder}
        value={typed}
        onChange={(e) => {
          setTyped(e.target.value)
          const now = matching(e.target.value)
          if (!now.some((o) => o.value === value)) onChange(now[0]?.value ?? '')
        }}
        onKeyDown={onKeyDown}
      />
      <ul ref={list} id={`${id}-list`} role="listbox" aria-label={label} className="filter-list">
        {matches.map((o, i) => (
          <li key={o.value} id={optionId(i)} role="option" aria-selected={i === at} onMouseDown={(e) => e.preventDefault()} onClick={() => choose(i)}>
            {o.label}
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Whether the page runs on a Mac, where the command key is ⌘. */
export const MAC = /Mac|iPhone|iPad/.test(navigator.platform)

/** A key cap for `keys`, such as ['⌘', 'K']. */
export function Kbd({ keys }: { keys: string[] }) {
  return (
    <kbd className="kbd" aria-hidden>
      {keys.map((k) => (MAC ? k : k === '⌘' ? 'Ctrl+' : k === '⌃' ? 'Ctrl+' : k)).join('')}
    </kbd>
  )
}

/**
 * Something that leaves with an animation: the last value stays for `ms` after it went away, marked
 * as leaving, so it can play its way out. Reduced motion takes it away at once.
 */
export function usePresence<T>(value: T | null, ms: number): { shown: T | null; leaving: boolean } {
  const [held, setHeld] = useState<T | null>(value)
  useEffect(() => {
    if (value !== null) {
      setHeld(value)
      return
    }
    const quick = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const timer = window.setTimeout(() => setHeld(null), quick ? 0 : ms)
    return () => window.clearTimeout(timer)
  }, [value, ms])
  return value !== null ? { shown: value, leaving: false } : { shown: held, leaving: held !== null }
}

/**
 * `confirm`: the question the entry asks where it is: the first choice arms it and shows the question,
 * the second runs it. `checked`: the entry is one choice of a set, marked when it is the chosen one.
 * `hint`: a quiet second line under the label. `disabled`: shown faint, passed over by the keys, never chosen.
 */
export type MenuEntry = { label: string; icon?: ReactNode; keys?: string; danger?: boolean; confirm?: string; checked?: boolean; hint?: string; disabled?: boolean; onSelect(): void } | 'separator'

/** How wide a menu grows while it asks an entry's question, so the question reads in a few lines. */
const ASKING_WIDTH = 264
/** How far a menu keeps from its trigger, and from the window's edges. */
const GAP = 6
const EDGE = 8

/**
 * A menu under its trigger, or at a point of the page (`at`, as a context menu, open from the start;
 * `onClose` says when it went). It keeps inside the window: with no room below its trigger it opens
 * above it, and lines up with the trigger's left edge, or with its right one by `align`. `head`, over
 * the entries, says what they are for; `fit` makes it as wide as its trigger at least, as a field's list is. Nothing is lit until the pointer or
 * a key says so; a soft highlight glides to the lit item. Arrow keys, Home and End move, Enter or Space
 * chooses, Escape and Tab close and give the focus back. It enters with a short scale from its corner
 * and leaves at once. An entry with a question asks it in place: its label turns into the confirmation
 * and the question unfolds under it; choosing it again runs it, and Escape takes the question back. It
 * is drawn over the whole page, so nothing around its trigger (a dialog, a scrolled panel) cuts it off.
 */
export function Menu({
  label,
  entries,
  trigger,
  at: point,
  onClose,
  head,
  fit = false,
  align = 'start',
}: {
  label: string
  entries: MenuEntry[]
  trigger?(props: { ref(el: HTMLElement | null): void; open: boolean; toggle(): void; onKeyDown(e: KeyboardEvent): void }): ReactNode
  at?: { left: number; top: number }
  onClose?(): void
  head?: ReactNode
  fit?: boolean
  align?: 'start' | 'end'
}) {
  const [open, setOpen] = useState(point !== undefined)
  const [lit, setLit] = useState(-1)
  const [armed, setArmed] = useState(-1)
  const anchor = useRef<HTMLElement | null>(null)
  const panel = useRef<HTMLDivElement | null>(null)
  const glow = useRef<HTMLSpanElement | null>(null)
  const [width, setWidth] = useState<number | undefined>(undefined)
  const items = entries.filter((e): e is Exclude<MenuEntry, 'separator'> => e !== 'separator')
  /** The next item from `from` that can be chosen, going `by`; -1 when none can. */
  const next = (from: number, by: 1 | -1) => {
    const n = items.length
    const start = from < 0 ? (by > 0 ? -1 : n) : from
    for (let k = 1; k <= n; k++) {
      const i = (((start + by * k) % n) + n) % n
      if (!items[i]?.disabled) return i
    }
    return -1
  }

  const close = useCallback(
    (refocus: boolean) => {
      setOpen(false)
      setLit(-1)
      setArmed(-1)
      if (refocus) anchor.current?.focus()
      onClose?.()
    },
    [onClose],
  )
  const show = (first: number) => {
    if (fit) setWidth(anchor.current?.getBoundingClientRect().width)
    setOpen(true)
    setLit(first)
  }

  useEffect(() => {
    if (!open) return
    panel.current?.focus()
    const outside = (e: PointerEvent) => {
      if (!panel.current?.contains(e.target as Node) && !anchor.current?.contains(e.target as Node)) close(false)
    }
    window.addEventListener('pointerdown', outside, true)
    return () => window.removeEventListener('pointerdown', outside, true)
  }, [open, close])

  // Placed after each change of what it holds: under the trigger, else over it, else as low as fits; its
  // right edge in the window, the width it grows to while asking counted.
  useLayoutEffect(() => {
    const el = panel.current
    if (!el) return
    const r = anchor.current?.getBoundingClientRect()
    const wide = Math.max(el.offsetWidth, armed >= 0 ? ASKING_WIDTH : 0)
    const tall = el.offsetHeight
    const want = point ?? { left: r === undefined ? EDGE : align === 'end' ? r.right - wide : r.left, top: (r?.bottom ?? EDGE) + GAP }
    const below = want.top + tall <= window.innerHeight - EDGE
    const above = !below && r !== undefined && r.top - GAP - tall >= EDGE
    const top = below ? want.top : above ? r.top - GAP - tall : Math.max(EDGE, window.innerHeight - EDGE - tall)
    el.style.left = `${Math.max(EDGE, Math.min(want.left, window.innerWidth - EDGE - wide))}px`
    el.style.top = `${top}px`
    el.toggleAttribute('data-above', above)
  })

  useLayoutEffect(() => {
    const g = glow.current
    const el = panel.current?.querySelectorAll<HTMLElement>('.menu-item')[lit]
    if (!g) return
    if (!el) {
      g.style.opacity = '0'
      return
    }
    g.style.opacity = '1'
    g.style.transform = `translateY(${el.offsetTop}px)`
    g.style.height = `${el.offsetHeight}px`
  }, [lit, open, armed, entries])

  const choose = (i: number) => {
    const item = items[i]
    if (!item || item.disabled) return
    if (item.confirm !== undefined && armed !== i) {
      setArmed(i)
      setLit(i)
      return
    }
    close(true)
    item.onSelect()
  }
  const onPanelKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown') setLit((l) => next(l, 1))
    else if (e.key === 'ArrowUp') setLit((l) => next(l, -1))
    else if (e.key === 'Home') setLit(next(-1, 1))
    else if (e.key === 'End') setLit(next(-1, -1))
    else if (e.key === 'Enter' || e.key === ' ') choose(lit)
    else if (e.key === 'Escape') {
      e.stopPropagation()
      if (armed >= 0) setArmed(-1)
      else close(true)
    } else if (e.key === 'Tab') close(false)
    else return
    e.preventDefault()
  }
  const onTriggerKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      show(next(-1, 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      show(next(-1, -1))
    }
  }

  let index = -1
  return (
    <>
      {trigger?.({ ref: (el) => (anchor.current = el), open, toggle: () => (open ? close(false) : show(-1)), onKeyDown: onTriggerKey })}
      {open ? createPortal(
        <div
          ref={panel}
          role="menu"
          aria-label={label}
          tabIndex={-1}
          className="menu"
          style={{ left: point?.left ?? 0, top: point?.top ?? 0, ...(width === undefined ? {} : { minWidth: width }) }}
          onKeyDown={onPanelKey}
          data-chrome
          data-asking={armed >= 0 || undefined}
          data-end={align === 'end' || undefined}
        >
          {head ? <div className="menu-head">{head}</div> : null}
          <div className="menu-list" onPointerLeave={() => setLit(-1)}>
            <span ref={glow} className="menu-glow" aria-hidden />
            {entries.map((entry, k) => {
              if (entry === 'separator') return <div key={`sep-${k}`} className="menu-sep" role="separator" />
              const i = ++index
              const asking = i === armed
              const words = (
                <span className="menu-label" key={asking ? 'asking' : 'idle'}>
                  {asking ? tr`确认${entry.label}` : entry.label}
                </span>
              )
              const item = (
                <button
                  key={entry.label}
                  type="button"
                  role={entry.checked === undefined ? 'menuitem' : 'menuitemradio'}
                  aria-checked={entry.checked}
                  aria-disabled={entry.disabled || undefined}
                  tabIndex={-1}
                  className="menu-item"
                  data-lit={i === lit || undefined}
                  data-danger={entry.danger || undefined}
                  data-armed={asking || undefined}
                  aria-describedby={asking ? `menu-ask-${i}` : undefined}
                  onPointerMove={() => setLit(entry.disabled ? -1 : i)}
                  onClick={() => choose(i)}
                >
                  {entry.icon}
                  {entry.hint ? (
                    <span className="menu-text">
                      {words}
                      <span className="menu-hint">{entry.hint}</span>
                    </span>
                  ) : (
                    words
                  )}
                  {entry.keys ? <span className="keys">{entry.keys}</span> : null}
                  {entry.checked ? <Check className="menu-check" strokeWidth={2} aria-hidden /> : null}
                </button>
              )
              if (entry.confirm === undefined) return item
              return (
                <Fragment key={entry.label}>
                  {item}
                  <div className="menu-ask" id={`menu-ask-${i}`} data-open={asking || undefined} aria-hidden={!asking}>
                    <p>{entry.confirm}</p>
                  </div>
                </Fragment>
              )
            })}
          </div>
        </div>,
        document.body,
      ) : null}
    </>
  )
}

/** One option of a `Select`: a quiet second line, an icon before it, how many it holds, and whether it can be chosen. */
export type SelectOption = { value: string; label: string; hint?: string; icon?: ReactNode; count?: number; disabled?: boolean }

/**
 * One value among options in a field: the chosen one's name and a chevron, and under it the page's own
 * list of the options, the chosen one checked, each with its icon and second line. `placeholder` stands
 * in the field while no option is the chosen one.
 */
export function Select({ label, options, value, onChange, placeholder, disabled = false, className = '' }: { label: string; options: SelectOption[]; value: string; onChange(value: string): void; placeholder?: string; disabled?: boolean; className?: string }) {
  const chosen = options.find((o) => o.value === value)
  return (
    <Menu
      label={label}
      fit
      entries={options.map((o) => ({
        label: o.label,
        icon: o.icon,
        ...(o.hint ? { hint: o.hint } : {}),
        ...(o.count === undefined ? {} : { keys: String(o.count) }),
        disabled: o.disabled ?? false,
        checked: o.value === value,
        onSelect: () => onChange(o.value),
      }))}
      trigger={({ ref, open, toggle, onKeyDown }) => (
        <button ref={ref} type="button" className={`select-field ${className}`} aria-haspopup="menu" aria-expanded={open} aria-label={label} disabled={disabled} onClick={toggle} onKeyDown={onKeyDown}>
          {chosen?.icon}
          <span className={chosen ? 'select-value' : 'select-value select-empty'}>{chosen?.label ?? placeholder ?? ''}</span>
          <ChevronDown strokeWidth={1.75} aria-hidden />
        </button>
      )}
    />
  )
}

/**
 * The page's one tooltip, for anything with `data-tip`: after half a second under the pointer, at
 * once for keyboard focus, and at once for a neighbour while one was just shown. Escape hides it.
 */
export function TipLayer() {
  const [tip, setTip] = useState<{ text: string; left: number; top: number; instant: boolean } | null>(null)
  const el = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    let timer: number | undefined
    let warmUntil = 0
    let target: Element | null = null
    const place = (t: Element, instant: boolean) => {
      const text = t.getAttribute('data-tip')
      if (!text) return
      const r = t.getBoundingClientRect()
      setTip({ text, left: r.left + r.width / 2, top: r.top, instant })
    }
    const hide = () => {
      window.clearTimeout(timer)
      if (target) warmUntil = Date.now() + 300
      target = null
      setTip(null)
    }
    const over = (e: PointerEvent) => {
      const t = (e.target as Element | null)?.closest?.('[data-tip]') ?? null
      if (t === target) return
      hide()
      if (!t) return
      target = t
      const warm = Date.now() < warmUntil
      timer = window.setTimeout(() => place(t, warm), warm ? 0 : 500)
    }
    const focus = (e: FocusEvent) => {
      const t = e.target instanceof Element ? e.target.closest('[data-tip]') : null
      if (!t || !t.matches(':focus-visible')) return
      target = t
      place(t, false)
    }
    const key = (e: globalThis.KeyboardEvent) => e.key === 'Escape' && hide()
    document.addEventListener('pointerover', over)
    document.addEventListener('pointerdown', hide)
    document.addEventListener('focusin', focus)
    document.addEventListener('focusout', hide)
    document.addEventListener('keydown', key)
    document.addEventListener('scroll', hide, true)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('pointerover', over)
      document.removeEventListener('pointerdown', hide)
      document.removeEventListener('focusin', focus)
      document.removeEventListener('focusout', hide)
      document.removeEventListener('keydown', key)
      document.removeEventListener('scroll', hide, true)
    }
  }, [])
  // Above its target, or below when there is no room; inside the window either way.
  useLayoutEffect(() => {
    const t = el.current
    if (!t || !tip) return
    const w = t.offsetWidth
    const h = t.offsetHeight
    const left = Math.max(8, Math.min(window.innerWidth - w - 8, tip.left - w / 2))
    t.style.left = `${left}px`
    t.style.top = `${tip.top - h - 6 < 8 ? tip.top + 34 : tip.top - h - 6}px`
  }, [tip])
  if (!tip) return null
  return (
    <div ref={el} className="tip" role="tooltip" data-instant={tip.instant || undefined}>
      {tip.text}
    </div>
  )
}

type ResizerProps = {
  label: string
  value: number
  min: number
  max: number
  initial: number
  /** Which way a drag to the right moves the edge: the sidebar's edge follows the pointer, the panel's grows against it. */
  grows: 'right' | 'left'
  className: string
  onChange(value: number): void
  onDrag(dragging: boolean): void
}

/**
 * A handle between two panes: drag it, or focus it and use ← →, 16px a step and 48 with Shift, Home
 * and End for the narrowest and the widest; a double click puts the width back.
 */
export function Resizer({ label, value, min, max, initial, grows, className, onChange, onDrag }: ResizerProps) {
  const clamp = (n: number) => Math.min(max, Math.max(min, Math.round(n)))
  const sign = grows === 'right' ? 1 : -1
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={value}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      className={`resizer ${className}`}
      data-chrome
      onPointerDown={(e) => {
        if (e.button !== 0) return
        e.preventDefault()
        const el = e.currentTarget
        el.setPointerCapture(e.pointerId)
        el.dataset.active = ''
        const [x, from] = [e.clientX, value]
        onDrag(true)
        const move = (m: PointerEvent) => onChange(clamp(from + sign * (m.clientX - x)))
        const up = () => {
          delete el.dataset.active
          el.removeEventListener('pointermove', move)
          el.removeEventListener('pointerup', up)
          el.removeEventListener('pointercancel', up)
          onDrag(false)
        }
        el.addEventListener('pointermove', move)
        el.addEventListener('pointerup', up)
        el.addEventListener('pointercancel', up)
      }}
      onDoubleClick={() => onChange(initial)}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 48 : 16
        const to = e.key === 'ArrowRight' ? value + sign * step : e.key === 'ArrowLeft' ? value - sign * step : e.key === 'Home' ? min : e.key === 'End' ? max : null
        if (to === null) return
        e.preventDefault()
        onChange(clamp(to))
      }}
    />
  )
}
