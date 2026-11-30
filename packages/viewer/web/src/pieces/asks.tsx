// What waits for the owner, one shape wherever it shows: the home page, the menu bar panel, the Agent
// page. A head: who asks, as their mark and name, or what it is about when that names it better; what
// kind of ask where the name does not say it; a code the owner compares, set apart. Under it the
// asker's reason, at most two lines; then, grey, what answering does or how things stand, and what else
// it does behind ⓘ. The suggested answer is the one main button, the refusal a quiet one beside it, the
// rest in 「···」. The whole ask, as the text form says it, and its command are the tooltip. Once
// answered, it folds where it stood into one line: the answer, what came of it and when. The line keeps
// its place while the page is open, after the next answer no longer has the ask. An answer that failed
// leaves the ask open; its notice says why. `compact`, for the menu bar panel: no card around them; the
// head and one line under it, each cut to one line, and the answers.
import type { Action, Ask, Block, Cell, Link } from '@pneuma-base/kernel'
import { Check } from 'lucide-react'
import { useState, type KeyboardEvent } from 'react'
import { MoreMenu } from '../actions'
import { About, Moment } from '../cells'
import { useEnv, type Done } from '../env'
import { ViewIcon } from '../icons'
import { ActorBadge } from './actor'

type Asks = Extract<Block, { kind: 'asks' }>
type Folded = { ask: Ask; place: number; answer: string; done: Done; at: string }

/** The asks of this answer, with each folded one it no longer has put back at the place it had. */
function withFolded(asks: readonly Ask[], folded: ReadonlyMap<string, Folded>): Ask[] {
  const rows = [...asks]
  const gone = [...folded.values()].filter((f) => !asks.some((a) => a.key === f.ask.key)).sort((a, b) => a.place - b.place)
  for (const f of gone) rows.splice(Math.min(f.place, rows.length), 0, f.ask)
  return rows
}

/**
 * Where each answer stands, by its place in `actions`: the suggested one, else the first, the main
 * button; the first other one not marked for the menu nor dangerous, the refusal, quiet beside it; the
 * rest in the menu.
 */
function placeAnswers(actions: readonly Action[], suggested: number | undefined): { main: number | null; quiet: number | null; menu: number[] } {
  const main = actions.length === 0 ? null : (suggested ?? 0)
  const others = actions.map((_, i) => i).filter((i) => i !== main)
  const quiet = others.find((i) => actions[i]?.as !== 'menu' && actions[i]?.tone !== 'danger') ?? null
  return { main, quiet, menu: others.filter((i) => i !== quiet) }
}

/** Whether the ask says itself in parts; one that does not is its sentence under who raises it. */
const inParts = (ask: Ask) => ask.name !== undefined || ask.kind !== undefined || ask.code !== undefined || ask.why !== undefined || ask.note !== undefined

/** What heads an ask in place of who raises it: its `name`, else, for a plugin's ask about a place, the place. */
const nameOf = (ask: Ask): Cell | null => ask.name ?? (typeof ask.by === 'string' && ask.about !== null ? { text: ask.about } : null)

/** A name with its icon in a mark's place; with a link, or about a place, it opens what it names. */
function Name({ cell, about }: { cell: Cell; about: string | null }) {
  const { onLink } = useEnv()
  const link: Link | null = cell.link ?? (about === null ? null : { view: 'item', params: { path: about }, target: 'panel' })
  const open = link === null ? {} : { role: 'link', tabIndex: 0, onClick: () => onLink(link), onKeyDown: (e: KeyboardEvent) => e.key === 'Enter' && onLink(link) }
  return (
    <span className="asks-name" data-link={link === null ? undefined : ''} {...open}>
      <span className="asks-icon" aria-hidden>
        {cell.icon ? <ViewIcon name={cell.icon} /> : null}
      </span>
      <span className="asks-name-text">{cell.text}</span>
    </span>
  )
}

function Head({ ask }: { ask: Ask }) {
  const name = nameOf(ask)
  return (
    <p className="asks-head">
      {name ? <Name cell={name} about={ask.about} /> : <ActorBadge actor={ask.by} label />}
      {ask.kind ? <span className="asks-kind">{ask.kind}</span> : null}
      {ask.code ? <span className="asks-code">{ask.code}</span> : null}
    </p>
  )
}

function AskRow({ ask, compact, onAnswered }: { ask: Ask; compact: boolean; onAnswered(answer: string, done: Done): void }) {
  const { onAction, onLink } = useEnv()
  const [busy, setBusy] = useState<number | null>(null)
  const answer = async (i: number) => {
    const action = ask.actions[i]
    if (!action) return
    setBusy(i)
    const done = await onAction(action)
    setBusy(null)
    if (done && done.tone !== 'bad') onAnswered(action.label, done)
  }
  const line = inParts(ask) ? (ask.why ?? null) : ask.text
  // In the panel one line stands under the head: the reason, else how things stand.
  const note = compact && line !== null ? null : (ask.note ?? null)
  const tip = [ask.text, note === null ? ask.note : undefined, ask.command].filter((t) => t !== undefined && t !== line).join('\n')
  const { open } = ask
  const { main, quiet, menu } = placeAnswers(ask.actions, ask.suggested)
  const button = (i: number, primary: boolean) => {
    const action = ask.actions[i] as Action
    return (
      <button
        key={i}
        type="button"
        className={`btn btn-sm ${primary ? 'btn-primary' : ''} ${action.tone === 'danger' ? 'btn-danger' : ''}`}
        aria-busy={busy === i || undefined}
        disabled={busy !== null && busy !== i}
        onClick={() => void answer(i)}
      >
        {action.label}
      </button>
    )
  }
  return (
    <li className="asks-row">
      <div className="asks-says" title={tip || undefined}>
        <Head ask={ask} />
        {line !== null ? <p className="asks-why">{line}</p> : null}
        {note !== null ? (
          <p className="asks-note">
            <span className="asks-note-text">{note}</span>
            {ask.more && !compact ? <About text={ask.more} title={note} /> : null}
          </p>
        ) : null}
      </div>
      {open || main !== null ? (
        <div className="asks-answers">
          {open ? <button type="button" role="link" className="btn btn-sm btn-primary" onClick={() => onLink(open.link)}>{open.label}</button> : null}
          {main !== null ? button(main, !open) : null}
          {quiet !== null ? button(quiet, false) : null}
          <MoreMenu actions={menu.map((i) => ask.actions[i] as Action)} run={(a) => void answer(ask.actions.indexOf(a))} />
        </div>
      ) : null}
    </li>
  )
}

function FoldedRow({ folded }: { folded: Folded }) {
  return (
    <li className="asks-row" data-folded>
      <p className="asks-done" role="status" title={folded.ask.text}>
        <Check strokeWidth={2.25} aria-hidden data-tone={folded.done.tone} />
        <span className="asks-done-answer">{folded.answer}</span>
        <span className="asks-done-text">{folded.done.text}</span>
        <span className="asks-done-at">
          <Moment at={folded.at} />
        </span>
      </p>
    </li>
  )
}

export function AsksView({ block, compact = false }: { block: Asks; compact?: boolean }) {
  const [folded, setFolded] = useState<ReadonlyMap<string, Folded>>(() => new Map())
  const rows = withFolded(block.asks, folded)
  if (rows.length === 0) return <p className="asks-empty">{block.empty}</p>
  return (
    <ul className={compact ? 'asks' : 'card asks'} data-compact={compact || undefined}>
      {rows.map((ask, place) => {
        const done = folded.get(ask.key)
        return done ? (
          <FoldedRow key={ask.key} folded={done} />
        ) : (
          <AskRow key={ask.key} ask={ask} compact={compact} onAnswered={(answer, d) => setFolded((m) => new Map(m).set(ask.key, { ask, place, answer, done: d, at: new Date().toISOString() }))} />
        )
      })}
    </ul>
  )
}
