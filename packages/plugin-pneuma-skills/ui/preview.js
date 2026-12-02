// Pneuma Skills' own preview of a work, drawn in place in the main area, the item panel and the desk
// panel: a deck one slide at a time, a site page by page, or a gallery of finished media. Every word it
// shows comes in host.data, written by the plugin in the product's language; its colours are the
// page's tokens. Authored pages are shown only in sandboxed frames from the item's read-only web root.
// The contract is @pneuma-base/sdk/component; host.where is 'page', 'panel' or 'desk'.
/* global document, Image, requestAnimationFrame, ResizeObserver, URLSearchParams */

const CSS = `
* { box-sizing: border-box; }
.box { display: contents; }
.preview {
  display: flex;
  flex-direction: column;
  min-width: 0;
  margin: 0;
  overflow: hidden;
  color: var(--ink);
  font-family: var(--font-sans);
  font-size: 13px;
  line-height: 20px;
}
.preview:not([data-where='desk']) {
  width: 100%;
  max-width: calc(var(--tall) * var(--wide));
  margin-inline: auto;
  border-radius: var(--radius-card);
  background: var(--surface);
  box-shadow: var(--shadow-card);
}
/* A preview keeps the shape of what it shows (--wide, its width over its height): a deck its slide's, a
   site a screen's, a gallery 16:10. Past the height it may take (--tall) it narrows and stands centred,
   never a strip as wide as the room. */
.preview { --tall: min(72vh, 760px); --wide: 1.6; }
.preview[data-where='panel'] { --tall: min(64vh, 640px); }
.gallery { --tall: min(55vh, 520px); }
.preview[data-where='desk'] { height: 100%; gap: 8px; }
.preview:focus { outline: none; }
:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
button { font: inherit; color: inherit; }
[hidden] { display: none !important; }

.stage { position: relative; overflow: hidden; }
.stage iframe { display: block; border: 0; }
.status {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  margin: 0;
  padding: 16px;
  color: var(--ink-3);
  text-align: center;
}

/* A deck: the slide drawn at its canvas size and scaled to the room, letterboxed when the room is short. */
.deck .stage { flex: none; aspect-ratio: var(--ratio); background: var(--tray); }
.deck[data-where='desk'] { justify-content: center; }
.deck[data-where='desk'] .stage { flex: 0 1 auto; min-height: 0; max-height: none; background: transparent; }
.sheet { position: absolute; overflow: hidden; background: white; }
.deck[data-where='desk'] .sheet { border-radius: var(--radius-item); box-shadow: 0 0 0 0.5px var(--line-strong), 0 2px 8px -2px rgba(0, 0, 0, 0.18); }
.sheet iframe { transform-origin: 0 0; }
.bar {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 40px;
  padding: 6px 6px 6px 8px;
  box-shadow: inset 0 0.5px 0 var(--line);
}
.preview[data-where='desk'] .bar { min-height: 28px; padding: 0; box-shadow: none; }
.pick { display: flex; flex: 1 1 auto; align-items: center; min-width: 0; }
.pick-button {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 100%;
  height: 28px;
  padding: 0 6px;
  border: 0;
  border-radius: var(--radius-control);
  background: transparent;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 140ms ease;
}
.pick-button:hover, .pick-button[aria-expanded='true'] { background: var(--chip); }
.pick-button > span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pick-button svg { flex: none; width: 14px; height: 14px; color: var(--ink-3); transition: transform 180ms var(--ease); }
.pick-button[aria-expanded='true'] svg { transform: rotate(180deg); }
/* The slides as a list over the bar, inside the preview: the current one checked, the lit one on a grey wash. */
.deck { position: relative; }
.pick-list {
  position: absolute;
  left: 6px;
  bottom: 44px;
  z-index: 2;
  min-width: min(240px, calc(100% - 12px));
  max-width: calc(100% - 12px);
  max-height: calc(100% - 56px);
  margin: 0;
  padding: 4px;
  overflow: auto;
  list-style: none;
  border-radius: var(--radius-panel, 10px);
  background: var(--overlay, var(--surface));
  box-shadow: var(--shadow-popover, var(--shadow-card));
  transform-origin: bottom left;
  animation: pick-in 180ms var(--ease) both;
}
.pick-list:focus { outline: none; }
@keyframes pick-in { from { opacity: 0; transform: scale(0.97) translateY(4px); } }
.pick-list > li {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 30px;
  padding: 0 10px 0 8px;
  border-radius: var(--radius-item);
  color: var(--ink-2);
  cursor: pointer;
}
.pick-list > li[data-lit] { background: var(--chip); color: var(--ink); }
.pick-list > li[aria-selected='true'] { color: var(--ink-strong); font-weight: 500; }
.pick-list .number { flex: none; min-width: calc(var(--digits, 1) * 1ch); color: var(--ink-3); font-size: 12px; font-variant-numeric: tabular-nums; text-align: right; }
.pick-list .title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pick-list svg { flex: none; width: 14px; height: 14px; margin-left: auto; }
.pager { display: flex; flex: none; align-items: center; gap: 2px; }
.count {
  min-width: calc(var(--digits, 1) * 2ch + 3ch);
  color: var(--ink-2);
  font-size: 12.5px;
  font-variant-numeric: tabular-nums;
  text-align: center;
  white-space: nowrap;
}
.turn {
  display: inline-grid;
  place-items: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: var(--radius-control);
  background: none;
  color: var(--ink-3);
  cursor: pointer;
  transition: background-color 140ms ease, color 140ms ease, transform 160ms var(--ease);
}
.turn:hover:not([aria-disabled='true']) { background: var(--chip); color: var(--ink); }
.turn:active:not([aria-disabled='true']) { transform: scale(0.94); }
.turn[aria-disabled='true'] { opacity: 0.4; cursor: default; }
.turn svg { width: 16px; height: 16px; }

/* A site: its pages as tabs on a hairline, with a line that glides to the chosen one. */
.tabs {
  position: relative;
  display: flex;
  flex: none;
  gap: 2px;
  padding: 0 8px;
  overflow-x: auto;
  scrollbar-width: none;
  box-shadow: inset 0 -0.5px 0 var(--line);
}
.preview[data-where='desk'] .tabs { padding: 0; }
.tab {
  position: relative;
  flex: none;
  max-width: 16em;
  height: 36px;
  padding: 0 8px;
  border: 0;
  background: none;
  color: var(--ink-2);
  cursor: pointer;
  transition: color 140ms ease;
}
.tab:hover { color: var(--ink); }
.tab[aria-selected='true'] { color: var(--ink-strong); }
.tab:focus-visible { outline-offset: -2px; border-radius: var(--radius-control); }
.label { display: grid; min-width: 0; }
.label > span { grid-area: 1 / 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.label > span[aria-hidden], .tab[aria-selected='true'] .label > span { font-weight: 600; }
.label > span[aria-hidden] { visibility: hidden; }
.line {
  position: absolute;
  left: 0;
  bottom: 0;
  width: 1px;
  height: 2px;
  background: var(--ink-strong);
  transform-origin: 0 0;
  pointer-events: none;
}
.tabs.glides .line { transition: transform 220ms var(--ease); }
.site .stage { flex: none; aspect-ratio: 16 / 10; background: white; }
.site[data-where='desk'] .stage { flex: 1 1 auto; aspect-ratio: auto; height: auto; min-height: 0; border-radius: var(--radius-item); box-shadow: 0 0 0 0.5px var(--line-strong); }
.site .stage iframe { width: 100%; height: 100%; }

/* A gallery: the chosen piece large, the others as still frames, so only the chosen one plays. */
.show {
  display: grid;
  place-items: center;
  aspect-ratio: 16 / 10;
  padding: 12px;
}
.preview[data-where='desk'] .show { flex: 1 1 auto; aspect-ratio: auto; max-height: none; min-height: 0; padding: 0; }
.show > img, .show > video { width: 100%; height: 100%; min-height: 0; border-radius: var(--radius-item); object-fit: contain; }
.caption { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; padding: 6px 12px; font-size: 12px; overflow-wrap: anywhere; }
.preview[data-where='desk'] .caption { padding: 0 2px; }
.caption > span + span { flex: none; color: var(--ink-3); font-variant-numeric: tabular-nums; }
.thumbs { display: flex; flex: none; gap: 4px; padding: 6px 8px 8px; overflow-x: auto; scrollbar-width: thin; box-shadow: inset 0 0.5px 0 var(--line); }
.preview[data-where='desk'] .thumbs { padding: 0; box-shadow: none; }
.thumb {
  display: flex;
  flex: none;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  width: 78px;
  padding: 4px;
  border: 0;
  border-radius: var(--radius-item);
  background: none;
  color: var(--ink-2);
  font-size: 12px;
  line-height: 16px;
  cursor: pointer;
  transition: background-color 140ms ease, color 140ms ease;
}
.thumb:hover { background: var(--wash); }
.thumb[aria-selected='true'] { background: var(--select); color: var(--ink-strong); }
.thumb:focus-visible { outline-offset: -2px; }
.pic { display: grid; place-items: center; width: 64px; height: 42px; overflow: hidden; border-radius: 5px; background: var(--chip); color: var(--ink-3); }
.pic canvas { width: 100%; height: 100%; }
.pic svg { width: 18px; height: 18px; }
.name { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { transition-duration: 1ms !important; }
}
`

const ICONS = {
  left: '<path d="m15 18-6-6 6-6"/>',
  right: '<path d="m9 18 6-6-6-6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  film: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M7 3v18M3 7.5h4M3 12h18M3 16.5h4M17 3v18M17 7.5h4M17 16.5h4"/>',
  image: '<rect width="18" height="18" x="3" y="3" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>',
}

function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) svg.setAttribute(k, v)
  svg.innerHTML = ICONS[name]
  return svg
}

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined && v !== false) node.setAttribute(k, v === true ? '' : String(v))
  node.append(...children)
  return node
}

let ids = 0
const uid = () => `p${++ids}`

/**
 * The deck's slide picker: a button with the slide's title and, over the bar, the list of the slides,
 * the current one checked. Arrow keys, Home and End move the lit one, Enter or Space chooses it, Escape,
 * Tab and a press outside close the list.
 */
function picker(onPick) {
  const label = el('span')
  const button = el('button', { type: 'button', class: 'pick-button', 'aria-haspopup': 'listbox', 'aria-expanded': 'false' }, label, icon('down'))
  const list = el('ul', { class: 'pick-list', role: 'listbox', tabindex: '-1', id: uid(), hidden: true })
  button.setAttribute('aria-controls', list.id)
  let items = []
  let current = 0
  let lit = -1
  const light = (i) => {
    lit = Math.max(0, Math.min(items.length - 1, i))
    items.forEach((li, j) => li.toggleAttribute('data-lit', j === lit))
    items[lit]?.scrollIntoView({ block: 'nearest' })
    list.setAttribute('aria-activedescendant', items[lit]?.id ?? '')
  }
  const close = (refocus) => {
    list.hidden = true
    button.setAttribute('aria-expanded', 'false')
    if (refocus) button.focus()
  }
  const open = () => {
    list.hidden = false
    button.setAttribute('aria-expanded', 'true')
    light(current)
    list.focus()
  }
  const choose = (i) => {
    close(true)
    if (items[i]) onPick(i)
  }
  button.addEventListener('click', () => (list.hidden ? open() : close(false)))
  list.addEventListener('keydown', (event) => {
    const to = { ArrowDown: lit + 1, ArrowUp: lit - 1, Home: 0, End: items.length - 1 }[event.key]
    if (to !== undefined) light(to)
    else if (event.key === 'Enter' || event.key === ' ') choose(lit)
    else if (event.key === 'Escape') close(true)
    else if (event.key === 'Tab') close(false)
    else return
    event.preventDefault()
    event.stopPropagation()
  })
  list.addEventListener('pointermove', (event) => {
    const at = items.indexOf(event.target.closest('[role=option]'))
    if (at >= 0 && at !== lit) light(at)
  })
  list.addEventListener('click', (event) => choose(items.indexOf(event.target.closest('[role=option]'))))
  // In a shadow root a press outside is told by its path, its target being the host.
  const outside = (event) => {
    if (!list.hidden && !event.composedPath().some((n) => n === list || n === button)) close(false)
  }
  document.addEventListener('pointerdown', outside, true)
  return {
    button,
    list,
    named(text) {
      button.setAttribute('aria-label', text)
      list.setAttribute('aria-label', text)
    },
    pages(pages) {
      items = pages.map((p, i) => el('li', { role: 'option', id: uid(), 'aria-selected': 'false' }, el('span', { class: 'number' }, String(i + 1)), el('span', { class: 'title' }, p.title)))
      list.replaceChildren(...items)
    },
    at(i, title) {
      current = i
      label.textContent = title
      items.forEach((li, j) => {
        li.setAttribute('aria-selected', String(j === i))
        li.querySelector('svg')?.remove()
        if (j === i) li.append(icon('check'))
      })
    },
    remove() {
      document.removeEventListener('pointerdown', outside, true)
    },
  }
}

/** An authored page of the web root, by its path there. */
const pageUrl = (base, file, query) => base + file.split('/').map(encodeURIComponent).join('/') + (query ? `?${new URLSearchParams(query)}` : '')

/** A frame for an authored page: its own opaque origin, scripts allowed, no referrer. A new one each time, so the page's history is never the frame's. */
const frame = (src, title) => el('iframe', { title, sandbox: 'allow-scripts', referrerpolicy: 'no-referrer', src })

const disable = (button, off) => (off ? button.setAttribute('aria-disabled', 'true') : button.removeAttribute('aria-disabled'))

const sameList = (a, b, key) => a.length === b.length && a.every((x, i) => key(x) === key(b[i]))

/** Where a tab list's arrow keys, Home and End go from `at` among `count`, wrapping; undefined for any other key. */
function tabKey(event, at, count) {
  switch (event.key) {
    case 'ArrowRight':
      return (at + 1) % count
    case 'ArrowLeft':
      return (at + count - 1) % count
    case 'Home':
      return 0
    case 'End':
      return count - 1
  }
  return undefined
}

/** Tabs of class `kind`, one per choice, in a list of class `kinds`, with roving focus: the chosen one is the tab stop, and the arrows choose as they move. */
function tabList(kind, panel, onChoose) {
  const list = el('div', { role: 'tablist', class: `${kind}s` })
  let buttons = []
  let chosen = 0
  list.addEventListener('keydown', (event) => {
    const to = tabKey(event, chosen, buttons.length)
    if (to === undefined || buttons.length < 2) return
    event.preventDefault()
    event.stopPropagation()
    onChoose(to)
    buttons[to]?.focus()
  })
  return {
    list,
    set(contents, extra = []) {
      buttons = contents.map((content, i) => {
        const button = el('button', { type: 'button', role: 'tab', class: kind, id: `${panel.id}-tab-${i}`, 'aria-controls': panel.id }, ...content.nodes)
        if (content.title) button.title = content.title
        button.addEventListener('click', () => onChoose(i))
        return button
      })
      list.replaceChildren(...buttons, ...extra)
    },
    choose(i) {
      chosen = i
      buttons.forEach((b, j) => {
        b.setAttribute('aria-selected', String(i === j))
        b.tabIndex = i === j ? 0 : -1
      })
      panel.setAttribute('aria-labelledby', `${panel.id}-tab-${i}`)
      const b = buttons[i]
      if (!b) return
      const left = b.offsetLeft
      const right = left + b.offsetWidth
      if (left < list.scrollLeft) list.scrollLeft = left - 8
      else if (right > list.scrollLeft + list.clientWidth) list.scrollLeft = right - list.clientWidth + 8
    },
    get buttons() {
      return buttons
    },
  }
}

/** A deck: one slide at a time at its canvas size, scaled to the room, with the slide's title as a choice of slides and a compact pager. */
function deck(box, host) {
  let { data } = host
  let labels = data.labels
  let pages = data.pages
  let index = 0
  let base
  let shown = null
  let gone = false

  const figure = el('figure', { class: 'preview deck', 'data-where': host.where, tabindex: '-1' })
  const stage = el('div', { class: 'stage' })
  const sheet = el('div', { class: 'sheet' })
  const status = el('p', { class: 'status', role: 'status', hidden: true })
  stage.append(sheet, status)
  const pick = picker((i) => go(i))
  const previous = el('button', { type: 'button', class: 'turn' }, icon('left'))
  const count = el('span', { class: 'count', 'aria-live': 'polite', 'aria-atomic': 'true' })
  const next = el('button', { type: 'button', class: 'turn' }, icon('right'))
  const nav = el('nav', { class: 'pager' }, previous, count, next)
  const bar = el('div', { class: 'bar' }, el('span', { class: 'pick' }, pick.button), nav)
  figure.append(stage, bar, pick.list)
  box.append(figure)

  const fit = () => {
    if (shown === null) return
    const { width: cw, height: ch } = data.canvas
    const room = stage.getBoundingClientRect()
    const scale = Math.min(room.width / cw, room.height / ch)
    if (!(scale > 0)) return
    const w = cw * scale
    const h = ch * scale
    Object.assign(sheet.style, { left: `${(room.width - w) / 2}px`, top: `${(room.height - h) / 2}px`, width: `${w}px`, height: `${h}px` })
    shown.style.transform = `scale(${scale})`
  }
  const observer = new ResizeObserver(fit)
  observer.observe(stage)

  const words = () => {
    figure.setAttribute('aria-label', labels.region)
    pick.named(labels.choose)
    previous.setAttribute('aria-label', labels.previous)
    next.setAttribute('aria-label', labels.next)
    nav.setAttribute('aria-label', labels.pager)
    status.textContent = labels.failed
  }
  const slides = () => {
    stage.style.setProperty('--ratio', `${data.canvas.width} / ${data.canvas.height}`)
    figure.style.setProperty('--wide', String(data.canvas.width / data.canvas.height))
    figure.style.setProperty('--digits', String(String(pages.length).length))
    pick.pages(pages)
  }

  const draw = () => {
    const page = pages[index]
    bar.hidden = pages.length < 2
    if (!page) return
    count.textContent = `${index + 1} / ${pages.length}`
    pick.at(index, page.title)
    disable(previous, index === 0)
    disable(next, index === pages.length - 1)
    status.hidden = base !== null
    if (!base) return
    const { width, height, theme, root } = data.canvas
    const fresh = frame(pageUrl(base, page.file, { canvas: '1', ...(theme ? { theme } : {}), ...(root ? { root } : {}) }), page.title)
    Object.assign(fresh.style, { width: `${width}px`, height: `${height}px` })
    if (shown) shown.replaceWith(fresh)
    else sheet.append(fresh)
    shown = fresh
    fit()
  }

  const go = (to) => {
    const at = Math.max(0, Math.min(pages.length - 1, to))
    if (at === index) return
    index = at
    draw()
  }

  previous.addEventListener('click', () => go(index - 1))
  next.addEventListener('click', () => go(index + 1))
  figure.addEventListener('keydown', (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return
    const to = { ArrowLeft: index - 1, PageUp: index - 1, ArrowRight: index + 1, PageDown: index + 1, Home: 0, End: pages.length - 1 }[event.key]
    if (to === undefined) return
    event.preventDefault()
    event.stopPropagation()
    go(to)
  })

  words()
  slides()
  draw()
  host.webRoot.then(
    (root) => {
      if (gone) return
      base = root
      draw()
    },
    () => {
      if (gone) return
      base = null
      draw()
    },
  )

  return {
    update(next) {
      const before = data
      data = next.data
      labels = data.labels
      const kept = pages[index]?.file
      pages = data.pages
      index = Math.max(0, pages.findIndex((p) => p.file === kept))
      words()
      if (before.revision === data.revision && sameList(before.pages, pages, (p) => `${p.file}\n${p.title}`) && JSON.stringify(before.canvas) === JSON.stringify(data.canvas)) return
      slides()
      draw()
    },
    remove() {
      gone = true
      observer.disconnect()
      pick.remove()
    },
  }
}

/** A site: its page in a frame, links followed inside it, and its pages as tabs when it has more than one. */
function site(box, host) {
  let { data } = host
  let labels = data.labels
  let pages = data.pages
  let index = Math.max(0, pages.findIndex((p) => p.file === data.initial))
  let base
  let shown = null
  let gone = false

  const figure = el('figure', { class: 'preview site', 'data-where': host.where })
  const stage = el('div', { class: 'stage', id: uid() })
  const status = el('p', { class: 'status', role: 'status', hidden: true })
  stage.append(status)
  const line = el('span', { class: 'line', 'aria-hidden': 'true' })
  const tabs = tabList('tab', stage, choose)
  figure.append(tabs.list, stage)
  box.append(figure)

  const glide = () => {
    const b = tabs.buttons[index]
    if (b) line.style.transform = `translateX(${b.offsetLeft}px) scaleX(${b.offsetWidth})`
  }
  const observer = new ResizeObserver(glide)
  observer.observe(tabs.list)

  const words = () => {
    figure.setAttribute('aria-label', labels.region)
    tabs.list.setAttribute('aria-label', labels.pages)
    status.textContent = labels.failed
  }
  // Each label twice, the second only holding the width of its bold form, so choosing a tab moves no other.
  const pageTabs = () => {
    const tabbed = pages.length > 1
    tabs.list.hidden = !tabbed
    if (tabbed) stage.setAttribute('role', 'tabpanel')
    else stage.removeAttribute('role')
    tabs.set(pages.map((p) => ({ title: p.title, nodes: [el('span', { class: 'label' }, el('span', {}, p.title), el('span', { 'aria-hidden': 'true' }, p.title))] })), [line])
    if (!tabbed) stage.removeAttribute('aria-labelledby')
  }

  const draw = () => {
    const page = pages[index]
    if (!page) return
    if (pages.length > 1) tabs.choose(index)
    glide()
    status.hidden = base !== null
    if (!base) return
    const fresh = frame(pageUrl(base, page.file), page.title)
    if (shown) shown.replaceWith(fresh)
    else stage.append(fresh)
    shown = fresh
  }

  // Choosing the page shown again loads it again, as the way back from where its links led.
  function choose(i) {
    if (!pages[i]) return
    index = i
    draw()
  }

  words()
  pageTabs()
  draw()
  requestAnimationFrame(() => {
    glide()
    tabs.list.classList.add('glides')
  })
  host.webRoot.then(
    (root) => {
      if (gone) return
      base = root
      draw()
    },
    () => {
      if (gone) return
      base = null
      draw()
    },
  )

  return {
    update(next) {
      const before = data
      data = next.data
      labels = data.labels
      const kept = pages[index]?.file
      pages = data.pages
      index = Math.max(0, pages.findIndex((p) => p.file === kept))
      words()
      if (before.revision === data.revision && sameList(before.pages, pages, (p) => `${p.file}\n${p.title}`)) return
      pageTabs()
      draw()
    },
    remove() {
      gone = true
      observer.disconnect()
    },
  }
}

const VIDEO = /\.(?:mp4|m4v|mov|webm)$/i
const IMAGE = /\.(?:a?png|jpe?g|gif|webp|avif|svg)$/i

/** A still frame of the piece, or its kind's icon: an animated picture drawn once into a canvas does not play. */
function still(item, fileUrl) {
  const pic = el('span', { class: 'pic', 'aria-hidden': 'true' })
  const source = item.poster ?? (IMAGE.test(item.path) ? item.path : null)
  const fallback = () => pic.replaceChildren(icon(VIDEO.test(item.path) ? 'film' : 'image'))
  if (source === null) {
    fallback()
    return pic
  }
  const canvas = el('canvas', { width: 96, height: 64 })
  pic.append(canvas)
  const image = new Image()
  image.decoding = 'async'
  image.onerror = fallback
  image.onload = () => {
    const context = canvas.getContext('2d')
    if (!context || !image.naturalWidth || !image.naturalHeight) return fallback()
    const scale = Math.min(96 / image.naturalWidth, 64 / image.naturalHeight)
    const w = image.naturalWidth * scale
    const h = image.naturalHeight * scale
    context.drawImage(image, (96 - w) / 2, (64 - h) / 2, w, h)
  }
  image.src = fileUrl(source)
  return pic
}

/** The chosen piece, large: a picture, or a video that shows a frame before it plays. */
function piece(item, fileUrl) {
  if (!VIDEO.test(item.path)) return el('img', { src: fileUrl(item.path), alt: item.title, decoding: 'async' })
  const video = el('video', { src: `${fileUrl(item.path)}#t=0.001`, preload: 'metadata', playsinline: true, poster: item.poster ? fileUrl(item.poster) : null, 'aria-label': item.title })
  // The controls come with the metadata: before it, an engine's controls spin.
  const ready = () => (video.controls = true)
  video.addEventListener('loadedmetadata', ready)
  video.addEventListener('error', ready)
  return video
}

/** A gallery: the chosen piece large with its title, and the pieces as tabs of still frames. */
function gallery(box, host) {
  let { data } = host
  let labels = data.labels
  let items = data.items
  let index = 0
  const { fileUrl } = host

  const section = el('section', { class: 'preview gallery', 'data-where': host.where })
  const show = el('div', { class: 'show', id: uid() })
  const title = el('span')
  const count = el('span')
  const caption = el('div', { class: 'caption' }, title, count)
  const thumbs = tabList('thumb', show, choose)
  section.append(show, caption, thumbs.list)
  box.append(section)

  const words = () => {
    section.setAttribute('aria-label', labels.region)
    thumbs.list.setAttribute('aria-label', labels.items)
  }
  const pieces = () => {
    const tabbed = items.length > 1
    thumbs.list.hidden = !tabbed
    count.hidden = !tabbed
    if (tabbed) show.setAttribute('role', 'tabpanel')
    else show.removeAttribute('role')
    thumbs.set(items.map((item) => ({ title: item.title, nodes: [still(item, fileUrl), el('span', { class: 'name' }, item.title)] })))
    if (!tabbed) show.removeAttribute('aria-labelledby')
  }

  const draw = () => {
    const item = items[index]
    if (!item) return
    show.replaceChildren(piece(item, fileUrl))
    title.textContent = item.title
    count.textContent = `${index + 1} / ${items.length}`
    if (items.length > 1) thumbs.choose(index)
  }

  function choose(i) {
    if (!items[i] || i === index) return
    index = i
    draw()
  }

  words()
  pieces()
  draw()

  return {
    update(next) {
      const before = items
      data = next.data
      labels = data.labels
      const kept = items[index]?.path
      items = data.items
      index = Math.max(0, items.findIndex((item) => item.path === kept))
      words()
      if (sameList(before, items, (item) => `${item.path}\n${item.title}\n${item.poster ?? ''}`)) return
      pieces()
      draw()
    },
    remove() {},
  }
}

const DRAWS = { deck, site, gallery }

export function mount(root, host) {
  const style = el('style')
  style.textContent = CSS
  const box = el('div', { class: 'box' })
  root.append(style, box)
  let drawn = null
  const draw = (next) => {
    const kind = next.data?.kind
    if (drawn?.kind === kind) return drawn.update(next)
    drawn?.remove()
    box.replaceChildren()
    const make = Object.hasOwn(DRAWS, kind) ? DRAWS[kind] : null
    if (make === null) throw new Error(`no preview of kind ${String(kind)}`)
    drawn = { kind, ...make(box, next) }
  }
  draw(host)
  return {
    update: draw,
    unmount() {
      drawn?.remove()
      root.replaceChildren()
    },
  }
}
