// The mark of who did something. The owner is a button drawn with what they did where the row says it
// (feed.tsx), else their picture (owner.ts), else a person's outline on a grey disc; their name is the one set
// for this machine's pages. An agent of a known product is that
// product's icon in one colour, any other agent a face (agents/agent.svg), a plugin's name a puzzle
// piece: each a glyph with nothing under it, so they never look like the owner's buttons.
import type { ActorMark } from '@pneuma-base/kernel'
import { Puzzle, User, type LucideIcon } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { AGENT_GLYPH, useAgentIcon, useAgentTitle } from '../agents'
import { useOwner } from '../owner'
import { tr } from '../tr'

type Size = 18 | 24

/** What the owner did, as their mark draws it: its icon and its word. */
export type OwnerAct = { icon: ReactNode; word: string }

/** What a mark stands for, in words: the name it is shown by, and the grant an agent acted by where it is another name. */
const markWords = (shown: string, actor: ActorMark | string) => (typeof actor === 'string' || !actor.grant || actor.grant === shown ? shown : tr`${shown} · 授权 ${actor.grant}`)

function Mark({ kind, size, tip, children, svg }: { kind: 'owner' | 'person' | 'agent'; size: Size; tip: string | undefined; children?: ReactNode; svg?: string }) {
  const named = tip ? { role: 'img' as const, 'aria-label': tip, 'data-tip': tip } : { 'aria-hidden': true }
  const inside = svg === undefined ? { children } : { dangerouslySetInnerHTML: { __html: svg } }
  return <span className="actor" data-kind={kind} data-size={size} {...named} {...inside} />
}

const glyph = (Icon: LucideIcon) => <Icon strokeWidth={1.75} aria-hidden />

/** The owner's picture over their outline, shown once it has loaded: the outline stays while it loads and when it fails. */
function Picture({ src }: { src: string }) {
  const [shown, setShown] = useState<string | null>(null)
  return <img src={src} alt="" draggable={false} decoding="async" data-shown={shown === src || undefined} onLoad={() => setShown(src)} ref={(el) => { if (el?.complete && el.naturalWidth > 0 && shown !== src) setShown(src) }} />
}

/**
 * The mark; with `label`, the name after it. The mark is for the eye: the name is in the text around it
 * or after it; with `titled`, where no text says it, the mark carries the name, and the grant, itself.
 * An agent of a known product is shown by the product's name (Claude Code), its own name in the grant.
 * `act`: what the owner did, drawn on their button and said after their name.
 */
export function ActorBadge({ actor, size = 18, label = false, titled = false, act }: { actor: ActorMark | string; size?: Size; label?: boolean; titled?: boolean; act?: OwnerAct }) {
  const name = typeof actor === 'string' ? actor : actor.name
  const agent = typeof actor !== 'string' && actor.kind === 'agent'
  const owner = typeof actor !== 'string' && actor.kind === 'owner'
  const product = useAgentTitle(agent ? name : '')
  const svg = useAgentIcon(agent ? name : '')
  const me = useOwner()
  const shown = (owner ? me.name : product) ?? name
  const words = owner && act ? `${shown} · ${act.word}` : markWords(shown, actor)
  const tip = titled || shown !== name || (owner && act) ? words : undefined
  const mark = owner && act ? (
    <Mark kind="owner" size={size} tip={tip}>
      {act.icon}
    </Mark>
  ) : owner ? (
    <Mark kind="person" size={size} tip={tip}>
      <User strokeWidth={1.8} aria-hidden />
      {me.avatar ? <Picture src={me.avatar} /> : null}
    </Mark>
  ) : agent ? (
    <Mark kind="agent" size={size} tip={tip} svg={svg ?? AGENT_GLYPH} />
  ) : (
    <Mark kind="agent" size={size} tip={tip}>
      {glyph(Puzzle)}
    </Mark>
  )
  if (!label) return mark
  return (
    <span className="actor-named">
      {mark}
      <span className="actor-name">{shown}</span>
    </span>
  )
}
