// Authored pages run on an opaque origin with a read-only URL to their bundled assets.
import type { Block } from '@pneuma-base/kernel'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { api } from '../api'
import { tr } from '../tr'
import { PreviewTabs } from './preview-tabs'

export function WebPreview({ block }: { block: Extract<Block, { kind: 'web-preview' }> }) {
  const [scope, setScope] = useState<{ path: string; base: string } | null>(null)
  const id = useId()
  const [selected, setSelected] = useState<string | null>(null)
  const [reload, setReload] = useState(0)
  const [width, setWidth] = useState(0)
  const box = useRef<HTMLDivElement>(null)
  const index = Math.max(0, block.pages.findIndex(page => page.file === (selected ?? block.initial)))
  const page = block.pages[index]
  const canvas = block.canvas
  const path = block.path
  useEffect(() => {
    let live = true
    void api.webPreview(path).then(({ base }) => { if (live) setScope({ path, base }) }, () => { if (live) setScope({ path, base: '' }) })
    return () => { live = false }
  }, [path])
  useEffect(() => {
    if (!box.current) return
    const observer = new ResizeObserver(([entry]) => setWidth(entry?.contentRect.width ?? 0))
    observer.observe(box.current)
    return () => observer.disconnect()
  }, [])
  const turn = (delta: number) => { const next = block.pages[index + delta]; if (next) setSelected(next.file) }
  const base = scope?.path === path ? scope.base : null
  const src = base && page ? base + page.file.split('/').map(encodeURIComponent).join('/') + (canvas ? '?' + new URLSearchParams({ canvas: '1', ...(canvas.theme ? { theme: canvas.theme } : {}), ...(canvas.root ? { root: canvas.root } : {}) }) : '') : null
  const tabbed = !canvas && block.pages.length > 1
  return <figure className="card work-web-preview" aria-label={tr`作品预览`}>
    {tabbed ? <PreviewTabs id={id} label={tr`网站页面`} active={index} choices={block.pages.map(p => ({ key: p.file, title: p.title }))}
      onSelect={to => {
        const next = block.pages[to]
        if (!next) return
        if (to === index) setReload(value => value + 1)
        setSelected(next.file)
      }} /> : null}
    <div id={id} role={tabbed ? 'tabpanel' : undefined} aria-labelledby={tabbed ? id + '-tab-' + index : undefined} ref={box} className="work-web-stage" style={canvas ? { aspectRatio: `${canvas.width}/${canvas.height}` } : undefined}>
      {src && page ? <iframe title={page.title} key={src + ':' + block.revision + ':' + reload} sandbox="allow-scripts" referrerPolicy="no-referrer" src={src}
        style={canvas ? { width: canvas.width, height: canvas.height, transform: `scale(${width / canvas.width})`, transformOrigin: 'top left' } : undefined} />
        : <p role="status">{base === null ? tr`预览加载中` : tr`无法打开预览`}</p>}
    </div>
    {canvas && page && block.pages.length > 1 ? <figcaption>
      <button type="button" className="icon-btn" aria-label={tr`上一页`} disabled={index === 0} onClick={() => turn(-1)}><ChevronLeft aria-hidden /></button>
      <span>{index + 1} / {block.pages.length}</span>
      <select aria-label={tr`选择页面`} value={page.file} onChange={e => setSelected(e.target.value)}>{block.pages.map(p => <option key={p.file} value={p.file}>{p.title}</option>)}</select>
      <button type="button" className="icon-btn" aria-label={tr`下一页`} disabled={index === block.pages.length - 1} onClick={() => turn(1)}><ChevronRight aria-hidden /></button>
    </figcaption> : null}
  </figure>
}
