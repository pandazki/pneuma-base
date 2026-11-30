// The mark of who did something. The owner is their picture (owner.ts), else a person's outline on a grey
// disc, by the name set for this machine's pages. An agent of a known product is that product's icon in
// one colour, any other agent a face (agents/agent.svg), each sized in its square to look as large as
// the others; a plugin's name is a puzzle piece.
import type { ActorMark } from '@pneuma-base/kernel'
import { Puzzle, User } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { AGENT_GLYPH, useAgentIcon, useAgentTitle } from '../agents'
import { isMe, useOwner } from '../owner'
import { tr } from '../tr'

type Size = 18 | 24 | 40

/** What a mark stands for, in words: the name it is shown by, and the grant an agent acted by where it is another name. */
const markWords = (shown: string, actor: ActorMark | string) => (typeof actor === 'string' || !actor.grant || actor.grant === shown ? shown : tr`${shown} · 授权 ${actor.grant}`)

function Mark({ kind, size, tip, children, svg }: { kind: 'person' | 'agent' | 'plugin'; size: Size; tip: string | undefined; children?: ReactNode; svg?: string }) {
  const named = tip ? { role: 'img' as const, 'aria-label': tip, 'data-tip': tip } : { 'aria-hidden': true }
  const inside = svg === undefined ? { children } : { dangerouslySetInnerHTML: { __html: svg } }
  return <span className="actor" data-kind={kind} data-size={size} {...named} {...inside} />
}

/** The owner's picture over their outline, shown once it has loaded: the outline stays while it loads and when it fails. */
function Picture({ src }: { src: string }) {
  const [shown, setShown] = useState<string | null>(null)
  return <img src={src} alt="" draggable={false} decoding="async" data-shown={shown === src || undefined} onLoad={() => setShown(src)} ref={(el) => { if (el?.complete && el.naturalWidth > 0 && shown !== src) setShown(src) }} />
}

/**
 * The mark; with `label`, the name after it. The mark is for the eye: the name is in the text around it
 * or after it; with `titled`, where no text says it, the mark carries the name, and the grant, itself.
 * An agent of a known product is shown by the product's name (Claude Code), its own name in the grant.
 */
export function ActorBadge({ actor, size = 18, label = false, titled = false }: { actor: ActorMark | string; size?: Size; label?: boolean; titled?: boolean }) {
  const name = typeof actor === 'string' ? actor : actor.name
  const agent = typeof actor !== 'string' && actor.kind === 'agent'
  const owner = typeof actor !== 'string' && actor.kind === 'owner'
  const product = useAgentTitle(agent ? name : '')
  const svg = useAgentIcon(agent ? name : '')
  const me = useOwner()
  // The name and picture set at this machine are its person's: another person is shown by their own name.
  const mine = owner && isMe(me, actor.id)
  const shown = (mine ? me.name : product) ?? name
  const tip = titled || shown !== name ? markWords(shown, actor) : undefined
  const mark = owner ? (
    <Mark kind="person" size={size} tip={tip}>
      <User strokeWidth={1.8} aria-hidden />
      {mine && me.avatar ? <Picture src={me.avatar} /> : null}
    </Mark>
  ) : agent ? (
    <Mark kind="agent" size={size} tip={tip} svg={svg ?? AGENT_GLYPH} />
  ) : (
    <Mark kind="plugin" size={size} tip={tip}>
      <Puzzle strokeWidth={1.75} aria-hidden />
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
