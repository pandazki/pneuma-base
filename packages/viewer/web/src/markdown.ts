// Markdown as the page draws it, loaded only when a page shows some: GitHub's flavour, with emphasis
// that holds in Chinese, Japanese and Korean text, math, footnotes, alerts, anchors on headings and
// highlighted code; Mermaid diagrams are drawn once the HTML is in place. The HTML is sanitized before
// it is shown: what is in a library is often written by agents.
import DOMPurify from 'dompurify'
import hljs from 'highlight.js/lib/common'
import 'katex/dist/katex.min.css'
import { Marked } from 'marked'
import markedAlert from 'marked-alert'
import markedCjkFriendly from 'marked-cjk-friendly'
import markedFootnote from 'marked-footnote'
import { gfmHeadingId } from 'marked-gfm-heading-id'
import { markedHighlight } from 'marked-highlight'
import markedKatex from 'marked-katex-extension'
import { api } from './api'
import { picturePaths, resolvePath } from './paths'
import { tr } from './tr'

const marked = new Marked(
  markedCjkFriendly(),
  gfmHeadingId({ prefix: 'md-' }),
  markedFootnote({ description: tr`脚注` }),
  markedAlert({
    variants: [
      { type: 'note', icon: '', title: tr`备注` },
      { type: 'tip', icon: '', title: tr`提示` },
      { type: 'important', icon: '', title: tr`重要` },
      { type: 'warning', icon: '', title: tr`警告` },
      { type: 'caution', icon: '', title: tr`注意` },
    ],
  }),
  markedKatex({ throwOnError: false, nonStandard: true }),
  markedHighlight({
    langPrefix: 'hljs language-',
    highlight: (code, lang) => (lang !== 'mermaid' && hljs.getLanguage(lang) ? hljs.highlight(code, { language: lang, ignoreIllegals: true }).value : code),
  }),
)

/** The folder the Markdown being sanitized is in, for its relative links and pictures, and how a file beside it is read. */
let folder = ''
let fileUrl: (path: string) => string = api.fileUrl
/** The library's folder on the server's machine, for a picture named by its absolute path; null when unknown. */
let root: string | null = null

// A link out of the library opens outside the page; one into it names the library file it points at,
// and its address reads that file through the file route, as a picture in the library is read.
DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node instanceof HTMLAnchorElement) {
    const href = node.getAttribute('href') ?? ''
    if (/^(https?|mailto):/i.test(href)) {
      node.setAttribute('target', '_blank')
      node.setAttribute('rel', 'noopener noreferrer')
    } else if (!href.startsWith('#')) {
      const path = resolvePath(folder, href)
      if (path === null) node.removeAttribute('href')
      else {
        node.setAttribute('data-path', path)
        node.setAttribute('href', fileUrl(path))
      }
    }
  } else if (node instanceof HTMLImageElement) {
    const next = nextPlaces.get(node)
    if (next !== undefined) node.setAttribute('data-next', next.join('\n'))
  }
})

/** The places after the first of each picture: the page tries the next (`data-next`) when one does not load. */
const nextPlaces = new WeakMap<Element, string[]>()

// A picture in the library is read through the file route, from the likeliest of its places. Read before
// DOMPurify judges the address, so one named by a file URL is read from the library, not dropped.
DOMPurify.addHook('uponSanitizeAttribute', (node, data) => {
  if (!(node instanceof HTMLImageElement) || data.attrName !== 'src' || /^(https?|data):/i.test(data.attrValue)) return
  const [first, ...rest] = picturePaths(folder, data.attrValue, root).map(fileUrl)
  if (first === undefined) data.keepAttr = false
  else {
    data.attrValue = first
    if (rest.length > 0) nextPlaces.set(node, rest)
  }
})

/**
 * The Markdown of a file in `dir` as sanitized HTML; `urlOf` reads a file it names, by its path beside the
 * file; `library` is the library's folder, for a picture named by its absolute path.
 */
export function render(source: string, dir: string, urlOf: (path: string) => string = api.fileUrl, library: string | null = null): string {
  folder = dir
  fileUrl = urlOf
  root = library
  try {
    const html = marked.parse(source, { async: false })
    // No style sheet in any namespace: its rules could select on the token in the file addresses and send it out. Maths keeps its inline styles.
    return DOMPurify.sanitize(html, { USE_PROFILES: { html: true, svg: true, mathMl: true }, ADD_ATTR: ['target'], FORBID_TAGS: ['style', 'link'] })
  } finally {
    folder = ''
    fileUrl = api.fileUrl
    root = null
  }
}

let diagrams = 0

/** Draws each Mermaid block in `root` in the page's scheme; a block Mermaid cannot read stays as code. */
export async function drawDiagrams(root: HTMLElement, dark: boolean): Promise<void> {
  const blocks = [...root.querySelectorAll<HTMLElement>('pre > code.language-mermaid')]
  if (blocks.length === 0) return
  const { default: mermaid } = await import('mermaid')
  // A diagram's own settings may not write style rules: the keys that are CSS as written stay the page's.
  const secure = ['secure', 'securityLevel', 'startOnLoad', 'maxTextSize', 'suppressErrorRendering', 'maxEdges', 'themeCSS', 'fontFamily', 'altFontFamily']
  mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: dark ? 'dark' : 'default', fontFamily: 'inherit', secure })
  for (const code of blocks) {
    const pre = code.parentElement
    if (!pre?.isConnected) continue
    try {
      const { svg } = await mermaid.render(`mermaid-${++diagrams}`, code.textContent ?? '')
      const figure = document.createElement('figure')
      figure.className = 'md-diagram'
      figure.innerHTML = svg
      pre.replaceWith(figure)
    } catch {
      pre.dataset.failed = ''
    }
  }
}
