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
import { resolvePath } from './paths'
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
    const src = node.getAttribute('src') ?? ''
    if (/^(https?|data):/i.test(src)) return
    const path = resolvePath(folder, src)
    if (path === null) node.removeAttribute('src')
    else node.setAttribute('src', fileUrl(path))
  }
})

/** The Markdown of a file in `dir` as sanitized HTML; `urlOf` reads a file it names, by its path beside the file. */
export function render(source: string, dir: string, urlOf: (path: string) => string = api.fileUrl): string {
  folder = dir
  fileUrl = urlOf
  try {
    const html = marked.parse(source, { async: false })
    return DOMPurify.sanitize(html, { USE_PROFILES: { html: true, svg: true, mathMl: true }, ADD_ATTR: ['target'] })
  } finally {
    folder = ''
    fileUrl = api.fileUrl
  }
}

let diagrams = 0

/** Draws each Mermaid block in `root` in the page's scheme; a block Mermaid cannot read stays as code. */
export async function drawDiagrams(root: HTMLElement, dark: boolean): Promise<void> {
  const blocks = [...root.querySelectorAll<HTMLElement>('pre > code.language-mermaid')]
  if (blocks.length === 0) return
  const { default: mermaid } = await import('mermaid')
  mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: dark ? 'dark' : 'default', fontFamily: 'inherit' })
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
