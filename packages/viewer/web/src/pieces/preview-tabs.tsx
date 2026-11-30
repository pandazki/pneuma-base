import { type KeyboardEvent, type ReactNode } from 'react'

type Choice = { key: string; title: string; thumbnail?: ReactNode }

export function PreviewTabs({ id, label, choices, active, onSelect }: {
  id: string; label: string; choices: Choice[]; active: number; onSelect(index: number): void
}) {
  const navigate = (event: KeyboardEvent<HTMLDivElement>) => {
    const count = choices.length
    let to: number
    switch (event.key) {
      case 'ArrowRight': to = (active + 1) % count; break
      case 'ArrowLeft': to = (active + count - 1) % count; break
      case 'Home': to = 0; break
      case 'End': to = count - 1; break
      default: return
    }
    event.preventDefault()
    event.stopPropagation()
    onSelect(to)
    event.currentTarget.querySelectorAll<HTMLButtonElement>('[role=tab]')[to]?.focus()
  }
  return <div role="tablist" aria-label={label} className="preview-tabs" onKeyDown={navigate}>
    {choices.map((choice, index) => <button key={choice.key} type="button" role="tab" id={id + '-tab-' + index} aria-controls={id}
      aria-selected={active === index} tabIndex={active === index ? 0 : -1} onClick={() => onSelect(index)} title={choice.title}>
      {choice.thumbnail}<span>{choice.title}</span>
    </button>)}
  </div>
}
