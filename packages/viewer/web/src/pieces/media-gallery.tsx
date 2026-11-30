import type { Block } from '@pneuma-base/kernel'
import { File, Film, Music } from 'lucide-react'
import { useId, useRef, useState } from 'react'
import { api } from '../api'
import { FilePreview, kindOf } from '../preview'
import { tr } from '../tr'
import { PreviewTabs } from './preview-tabs'

type Gallery = Extract<Block, { kind: 'media-gallery' }>

/** A still frame keeps animated thumbnails from playing alongside the selected work. */
function Thumbnail({ item }: { item: Gallery['items'][number] }) {
  const kind = kindOf(item.path)
  const source = item.poster ?? (kind === 'image' ? item.path : undefined)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [state, setState] = useState<'loading' | 'shown' | 'missing'>('loading')
  if (!source || state === 'missing') {
    const Icon = kind === 'video' ? Film : kind === 'audio' ? Music : File
    return <Icon aria-hidden />
  }
  return <span className="gallery-thumb" aria-hidden>
    <canvas ref={canvas} width={96} height={64} />
    {state === 'loading' ? <img alt="" src={api.fileUrl(source)} loading="lazy" decoding="async" onError={() => setState('missing')} onLoad={event => {
      const image = event.currentTarget
      const context = canvas.current?.getContext('2d')
      if (!context || !image.naturalWidth || !image.naturalHeight) { setState('missing'); return }
      const scale = Math.min(96 / image.naturalWidth, 64 / image.naturalHeight)
      const width = image.naturalWidth * scale, height = image.naturalHeight * scale
      context.drawImage(image, (96 - width) / 2, (64 - height) / 2, width, height)
      setState('shown')
    }} /> : null}
  </span>
}

export function MediaGallery({ items }: { items: Gallery['items'] }) {
  const id = useId()
  const [selected, setSelected] = useState('')
  const index = Math.max(0, items.findIndex(item => item.path === selected))
  const item = items[index]
  if (!item) return null
  const hasTabs = items.length > 1
  return <section className="card media-gallery" aria-label={tr`素材画廊`}>
    <div id={id} role={hasTabs ? 'tabpanel' : undefined} aria-labelledby={hasTabs ? id + '-tab-' + index : undefined}>
      <FilePreview path={item.path} />
    </div>
    <div className="gallery-caption"><span>{item.title}</span>{hasTabs ? <span>{index + 1} / {items.length}</span> : null}</div>
    {hasTabs ? <PreviewTabs id={id} label={tr`素材`} active={index}
      choices={items.map(choice => ({ key: choice.path, title: choice.title, thumbnail: <Thumbnail key={choice.poster ?? choice.path} item={choice} /> }))}
      onSelect={to => { if (items[to]) setSelected(items[to].path) }} /> : null}
  </section>
}
