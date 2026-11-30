// A file of the library shown in the main panel in place of the page: an image, a video or a sound, a
// PDF, Markdown drawn, or text, read through the file route; anything else says it cannot be shown
// here. Its head goes back to the page, to the file's details, and on to Finder or its default application.
// A file an item points at outside the library (a folder link's target) is drawn the same way, read
// through the outside route, with nothing that hands it to Finder or an application by a library path.
import type { Link } from '@pneuma-base/kernel'
import { ChevronLeft, FileQuestion, FolderSearch, Info, Maximize2, SquareArrowOutUpRight } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { api } from './api'
import { useEnv } from './env'
import { baseName, folderOf } from './paths'
import { IN_SHELL, tellShell, type ShellFileEvent } from './shell'
import { tr } from './tr'

type Kind = 'image' | 'video' | 'audio' | 'pdf' | 'markdown' | 'text'

const KINDS: [RegExp, Kind][] = [
  [/\.(a?png|jpe?g|gif|webp|avif|svg)$/i, 'image'],
  [/\.(mp4|m4v|mov|webm)$/i, 'video'],
  [/\.(mp3|m4a|aac|wav|flac|ogg|oga|aiff?)$/i, 'audio'],
  [/\.pdf$/i, 'pdf'],
  [/\.(md|markdown)$/i, 'markdown'],
]
export const kindOf = (path: string): Kind => KINDS.find(([re]) => re.test(path))?.[1] ?? 'text'

/** How much of a text the page draws. */
const TEXT_LIMIT = 200_000

const launch = (path: string) => {
  api.look(path)
  if (IN_SHELL) tellShell({ type: 'launch', paths: [path] })
  else window.open(api.fileUrl(path), '_blank', 'noopener,noreferrer')
}

/**
 * Where a preview reads a file: one of the library at `path`; or, with `item`, the file at `path` inside
 * what that item points at outside the library. `urlOf` reads any file beside it, as a picture in its Markdown names one.
 */
type Source = { path: string; item: string | null; urlOf(path: string): string }
const inLibrary = (path: string): Source => ({ path, item: null, urlOf: api.fileUrl })
const outsideOf = (item: string, path: string): Source => ({ path, item, urlOf: (p) => api.outsideUrl(item, p) })

export function InlinePreview({ path, onClose }: { path: string; onClose(): void }) {
  const { onLink } = useEnv()
  // Escape goes back, unless a dialog or a menu over the page takes it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('[role="dialog"], [role="menu"]')) return
      if (e.target instanceof Element && e.target.closest('input, textarea, select')) return
      e.preventDefault()
      onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  const name = baseName(path)
  const folder = folderOf(path)
  const kind = kindOf(path)
  const details: Link = { view: 'item', params: { path }, target: 'panel' }
  const source = useMemo(() => inLibrary(path), [path])
  return (
    <section className="inline-preview" aria-label={name}>
      <header className="page-head preview-head" data-drag>
        <button type="button" className="icon-btn" aria-label={tr`返回`} data-tip={tr`返回`} onClick={onClose}>
          <ChevronLeft strokeWidth={2} aria-hidden />
        </button>
        <h1 className="truncate">{name}</h1>
        {folder !== '' ? <p className="truncate">{folder}</p> : null}
        <div className="page-tools">
          <button type="button" className="icon-btn" aria-label={tr`显示详情`} data-tip={tr`显示详情`} onClick={() => onLink(details)}>
            <Info strokeWidth={2} aria-hidden />
          </button>
          {IN_SHELL ? (
            <button type="button" className="icon-btn" aria-label={tr`在访达中显示`} data-tip={tr`在访达中显示`} onClick={() => tellShell({ type: 'reveal', paths: [path] })}>
              <FolderSearch strokeWidth={2} aria-hidden />
            </button>
          ) : null}
          <button type="button" className="icon-btn" aria-label={tr`在默认应用中打开`} data-tip={tr`在默认应用中打开`} onClick={() => launch(path)}>
            <SquareArrowOutUpRight strokeWidth={2} aria-hidden />
          </button>
        </div>
      </header>
      <div className="preview-body" data-kind={kind}>
        <Content key={path} source={source} kind={kind} />
      </div>
    </section>
  )
}

/**
 * A file's preview inside a page, the panel or the browser's quick look: drawn as it is in place, in a
 * box that scrolls, with a way to show it in place.
 */
export function FilePreview({ path, file }: { path: string; file?: string | undefined }) {
  const { preview } = useEnv()
  const source = useMemo(() => (file === undefined ? inLibrary(path) : outsideOf(path, file)), [path, file])
  const kind = kindOf(source.path)
  return (
    <figure className="card file-preview" aria-label={tr`预览`}>
      <div className="preview-body" data-kind={kind}>
        <Content key={`${path}\u0000${file ?? ''}`} source={source} kind={kind} />
      </div>
      {file === undefined ? (
        <button type="button" className="icon-btn file-preview-expand" aria-label={tr`在主面板中显示`} data-tip={tr`在主面板中显示`} onClick={() => preview(path)}>
          <Maximize2 strokeWidth={2} aria-hidden />
        </button>
      ) : null}
    </figure>
  )
}

function Content({ source, kind }: { source: Source; kind: Kind }) {
  const url = source.urlOf(source.path)
  switch (kind) {
    case 'image':
      return <img className="preview-media" src={url} alt={source.path} />
    case 'video':
      return <Video source={source} />
    case 'audio':
      return <audio src={url} controls />
    case 'pdf':
      return <PdfDoc source={source} />
    default:
      return <TextContent source={source} markdown={kind === 'markdown'} />
  }
}

/** The largest thumbnail the app makes. */
const POSTER_PX = 1024

/** In the app, the system's thumbnail of the library file at `path`, as Quick Look draws it; null until it comes, and in a browser. */
function useSystemThumbnail(path: string | null): string | null {
  const [src, setSrc] = useState<string | null>(null)
  useEffect(() => {
    if (!IN_SHELL || path === null) return
    const onShell = (e: Event) => {
      const d = (e as CustomEvent<ShellFileEvent | undefined>).detail
      if (typeof d === 'object' && d !== null && 'thumbnail' in d && d.thumbnail.path === path && d.thumbnail.token === null) setSrc(d.thumbnail.src)
    }
    window.addEventListener('pneuma-shell', onShell)
    tellShell({ type: 'thumbnails', items: [{ path, token: null }], px: POSTER_PX })
    return () => window.removeEventListener('pneuma-shell', onShell)
  }, [path])
  return src
}

/**
 * A video shown at a frame before it plays: in the app, a library file by the system's thumbnail, as
 * Quick Look shows it; elsewhere by its first frame, which WebKit decodes before playing only when
 * asked to seek, as the start time in the address does. The controls come with the metadata: before
 * it, an engine's controls spin.
 */
function Video({ source }: { source: Source }) {
  const thumbnailed = IN_SHELL && source.item === null
  const poster = useSystemThumbnail(thumbnailed ? source.path : null)
  const [loaded, setLoaded] = useState(false)
  const url = source.urlOf(source.path)
  return (
    <video
      className="preview-media"
      src={thumbnailed ? url : `${url}#t=0.001`}
      poster={poster ?? undefined}
      preload="metadata"
      controls={loaded}
      playsInline
      onLoadedMetadata={() => setLoaded(true)}
      onError={() => setLoaded(true)}
    />
  )
}

type Read = string | 'binary' | 'missing' | null

/** A file as text: Markdown drawn, anything else as it is; a file that is no text says so. */
function TextContent({ source, markdown }: { source: Source; markdown: boolean }) {
  const { tick, preview, root } = useEnv()
  const [text, setText] = useState<Read>(null)
  const { path } = source
  useEffect(() => {
    let live = true
    fetch(source.urlOf(path))
      .then(async (res) => {
        const type = res.headers.get('content-type') ?? ''
        const read: Read = !res.ok ? 'missing' : type.startsWith('text/') ? await res.text() : 'binary'
        if (read === 'binary') void res.body?.cancel()
        if (live) setText(read)
      })
      .catch(() => live && setText('missing'))
    return () => {
      live = false
    }
  }, [source, path, tick])
  if (text === null) return <div className="loading skeleton h-24" aria-label={tr`预览加载中`} />
  if (text === 'missing') return <Unshown source={source} text={tr`无法读取文件。`} />
  if (text === 'binary') return <Unshown source={source} text={tr`无法在页面中预览此文件。`} />
  // A link in a file outside the library names no file of the library: it is left as text.
  if (markdown) return <MarkdownDoc source={text} dir={folderOf(path)} urlOf={source.urlOf} library={source.item === null ? root : null} onFile={source.item === null ? preview : null} />
  return (
    <figure className="preview-text-full">
      <pre>{text.slice(0, TEXT_LIMIT)}</pre>
      {text.length > TEXT_LIMIT ? <figcaption className="caption">{tr`仅显示前 ${TEXT_LIMIT.toLocaleString()} 个字符。`}</figcaption> : null}
    </figure>
  )
}

function Unshown({ source, text }: { source: Source; text: string }) {
  const { path } = source
  if (source.item !== null) {
    return (
      <div className="preview-none">
        <FileQuestion strokeWidth={1.25} aria-hidden />
        <p>{text}</p>
      </div>
    )
  }
  return (
    <div className="preview-none">
      <FileQuestion strokeWidth={1.25} aria-hidden />
      <p>{text}</p>
      <div className="preview-none-actions">
        {IN_SHELL ? (
          <button type="button" className="btn btn-sm" onClick={() => tellShell({ type: 'preview', paths: [path], at: 0 })}>
            {tr`快速查看`}
          </button>
        ) : null}
        <button type="button" className="btn btn-sm" onClick={() => launch(path)}>
          {tr`在默认应用中打开`}
        </button>
      </div>
    </div>
  )
}

const loadPdf = () => import('./pdf')

/** A PDF's pages one under another, and which of them is in view. */
function PdfDoc({ source }: { source: Source }) {
  const { path } = source
  const ref = useRef<HTMLDivElement | null>(null)
  const [at, setAt] = useState<{ page: number; pages: number } | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const into = ref.current
    const scroller = into?.closest<HTMLElement>('.preview-body')
    if (!into || !scroller) return
    let live = true
    let stop: (() => void) | null = null
    loadPdf()
      .then((m) => m.drawPdf(into, scroller, source.urlOf(path), (page, pages) => live && setAt({ page, pages })))
      .then(
        (s) => (live ? (stop = s) : s()),
        () => live && setFailed(true),
      )
    return () => {
      live = false
      stop?.()
      into.replaceChildren()
    }
  }, [source, path])
  if (failed) return <Unshown source={source} text={tr`无法读取文件。`} />
  return (
    <>
      <div ref={ref} className="pdf" />
      {at && at.pages > 1 ? <p className="pdf-at">{`${at.page} / ${at.pages}`}</p> : null}
    </>
  )
}

const loadMarkdown = () => import('./markdown')

/**
 * Markdown drawn as the page's own: a link to another file of the library shows that file here, one to
 * a heading or a footnote scrolls to it, one out of the library opens outside the page.
 */
function MarkdownDoc({ source, dir, urlOf, library, onFile }: { source: string; dir: string; urlOf(path: string): string; library: string | null; onFile: ((path: string) => void) | null }) {
  const ref = useRef<HTMLElement | null>(null)
  const [html, setHtml] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    void loadMarkdown().then((m) => live && setHtml(m.render(source, dir, urlOf, library)))
    return () => {
      live = false
    }
  }, [source, dir, urlOf, library])
  useEffect(() => {
    const el = ref.current
    if (html === null || el === null) return
    void loadMarkdown().then((m) => m.drawDiagrams(el, document.documentElement.dataset.scheme === 'dark'))
  }, [html])
  // A picture that does not load tries its next place; out of places, or out of the library, it leaves
  // its alt text where WebKit draws a broken box. Watched before the pictures can fail: their errors
  // come in later tasks.
  useLayoutEffect(() => {
    const el = ref.current
    if (html === null || el === null) return
    const unshown = (img: HTMLImageElement) => {
      const alt = document.createElement('span')
      alt.className = 'md-alt'
      alt.textContent = img.alt
      img.replaceWith(alt)
    }
    for (const img of el.querySelectorAll<HTMLImageElement>('img:not([src])')) unshown(img)
    const onError = (e: Event) => {
      if (!(e.target instanceof HTMLImageElement)) return
      const img = e.target
      const [next, ...rest] = (img.dataset.next ?? '').split('\n').filter((u) => u !== '')
      if (next === undefined) return unshown(img)
      img.dataset.next = rest.join('\n')
      img.src = next
    }
    el.addEventListener('error', onError, true)
    return () => el.removeEventListener('error', onError, true)
  }, [html])
  const onClick = (e: MouseEvent) => {
    const a = (e.target as HTMLElement).closest('a')
    if (a === null) return
    const href = a.getAttribute('href') ?? ''
    if (href.startsWith('#')) {
      e.preventDefault()
      ref.current?.querySelector(`#${CSS.escape(decodeURIComponent(href.slice(1)))}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' })
    } else if (a.dataset.path !== undefined) {
      e.preventDefault()
      onFile?.(a.dataset.path)
    }
  }
  if (html === null) return <div className="loading skeleton h-24" aria-label={tr`预览加载中`} />
  return <article ref={ref} className="md" onClick={onClick} dangerouslySetInnerHTML={{ __html: html }} />
}
