// A PDF as the page draws it, loaded only when a page shows one: its pages one under another at the
// width they are shown at, each drawn with pdf.js once it comes near the view, the file read through the
// file route a range at a time.
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist'
import worker from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

GlobalWorkerOptions.workerSrc = worker

/** How far outside the view a page is drawn before it is scrolled to. */
const AHEAD = '800px 0px'

/**
 * Draws the PDF at `url` into `into`, which scrolls in `scroller`: a canvas a page, sized by the first
 * page until it is drawn. `onPage` hears the page most in view and how many there are. Resolves to what
 * stops it; rejects when the file is no PDF it can read.
 */
export async function drawPdf(into: HTMLElement, scroller: HTMLElement, url: string, onPage: (page: number, pages: number) => void): Promise<() => void> {
  const task = getDocument({ url })
  const doc = await task.promise
  const first = (await doc.getPage(1)).getViewport({ scale: 1 })
  const pages = Array.from({ length: doc.numPages }, (_, i) => {
    const canvas = document.createElement('canvas')
    canvas.className = 'pdf-page'
    canvas.dataset.page = String(i + 1)
    canvas.style.aspectRatio = `${first.width} / ${first.height}`
    into.append(canvas)
    return canvas
  })
  const drawn = new Set<Element>()
  const draw = async (canvas: HTMLCanvasElement) => {
    if (drawn.has(canvas)) return
    drawn.add(canvas)
    const page = await doc.getPage(Number(canvas.dataset.page))
    const natural = page.getViewport({ scale: 1 })
    canvas.style.aspectRatio = `${natural.width} / ${natural.height}`
    const viewport = page.getViewport({ scale: (canvas.clientWidth * window.devicePixelRatio) / natural.width })
    canvas.width = Math.round(viewport.width)
    canvas.height = Math.round(viewport.height)
    await page.render({ canvas, viewport }).promise
  }
  const near = new IntersectionObserver((entries) => entries.forEach((e) => e.isIntersecting && void draw(e.target as HTMLCanvasElement)), { root: scroller, rootMargin: AHEAD })
  const inView = new Map<number, number>()
  const seen = new IntersectionObserver(
    (entries) => {
      for (const e of entries) inView.set(Number((e.target as HTMLElement).dataset.page), e.intersectionRatio)
      const most = [...inView].reduce((a, b) => (b[1] > a[1] ? b : a), [1, -1])
      onPage(most[0], pages.length)
    },
    { root: scroller, threshold: [0, 0.25, 0.5, 0.75, 1] },
  )
  for (const canvas of pages) {
    near.observe(canvas)
    seen.observe(canvas)
  }
  onPage(1, pages.length)
  return () => {
    near.disconnect()
    seen.disconnect()
    void task.destroy()
  }
}
