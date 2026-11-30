import type { Block } from '@pneuma-base/kernel'
import { useLayoutEffect, useRef, type KeyboardEvent } from 'react'
import { useEnv } from '../env'
import './view-tabs.css'

export function ViewTabs({ block }: { block: Extract<Block, { kind: 'view-tabs' }> }) {
  const { onLink } = useEnv()
  const strip = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const group = strip.current
    const selected = group?.querySelector<HTMLElement>('[aria-selected="true"]')
    if (!group || !selected) return
    const edge = selected.offsetLeft - group.scrollLeft
    if (edge < 0) group.scrollLeft += edge
    else if (edge + selected.offsetWidth > group.clientWidth) group.scrollLeft += edge + selected.offsetWidth - group.clientWidth
  }, [block.selected])
  function moveFocus(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const n = block.tabs.length
    const step = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? n - 1 : step ? (index + step + n) % n : null
    if (next === null) return
    event.preventDefault()
    strip.current?.querySelectorAll<HTMLButtonElement>('[role=tab]')[next]?.focus()
  }
  return <div className="view-tabs">
    <span className="view-tabs-label" aria-hidden>{block.label}</span>
    <div className="view-tabs-strip" role="tablist" aria-label={block.label} ref={strip}>
      {block.tabs.map((tab, index) => <button type="button" role="tab" key={tab.key} title={tab.label}
        aria-selected={tab.key === block.selected} tabIndex={tab.key === block.selected ? 0 : -1}
        onKeyDown={event => moveFocus(event, index)} onClick={() => { if (tab.key !== block.selected) onLink(tab.link, false, tab.counterpart) }}>{tab.label}</button>)}
    </div>
  </div>
}
