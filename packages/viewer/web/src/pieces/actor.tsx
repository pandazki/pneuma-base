// The mark of who did something. An agent of a known product is that product's own icon (agents/);
// any other agent is its letters (marks.ts) on a tint of the hue its name gives, so the same name looks
// the same on every page; the owner is 「我」 in a grey circle; a name given as a plain string, such as a
// plugin's, is its letters on grey, since only agents have colour.
import type { ActorMark } from '@pneuma-base/kernel'
import type { CSSProperties } from 'react'
import { useAgentIcon, useAgentTitle } from '../agents'
import { useMarkLetters } from '../marks'
import { tr } from '../tr'

type Size = 18 | 24

/** A hue from 0 to 359 for a name: a hash of its characters, the same everywhere. */
function hueOf(name: string): number {
  let hash = 0x811c9dc5
  for (let i = 0; i < name.length; i++) hash = Math.imul(hash ^ name.charCodeAt(i), 0x01000193)
  return (hash >>> 0) % 360
}

/** What a mark stands for, in words: the name it is shown by, and the grant an agent acted by where it is another name. */
const markWords = (shown: string, actor: ActorMark | string) => (typeof actor === 'string' || !actor.grant || actor.grant === shown ? shown : tr`${shown} · 授权 ${actor.grant}`)

function Mark({ kind, letters, icon, size, style, tip }: { kind: 'agent' | 'owner' | 'named' | 'product'; letters: string; icon?: string; size: Size; style?: CSSProperties; tip?: string }) {
  const named = tip ? { role: 'img' as const, 'aria-label': tip, 'data-tip': tip } : { 'aria-hidden': true }
  const inside = icon === undefined ? { children: letters } : { dangerouslySetInnerHTML: { __html: icon } }
  return <span className="actor" data-kind={kind} data-size={size} data-one={(icon === undefined && [...letters].length === 1) || undefined} style={style} {...named} {...inside} />
}

function NameMark({ name, kind, size, tip }: { name: string; kind: 'agent' | 'named'; size: Size; tip?: string }) {
  const letters = useMarkLetters(name)
  const icon = useAgentIcon(kind === 'agent' ? name : '')
  if (icon !== null) return <Mark kind="product" letters={letters} icon={icon} size={size} tip={tip} />
  return <Mark kind={kind} letters={letters} size={size} tip={tip} style={kind === 'agent' ? ({ '--hue': hueOf(name) } as CSSProperties) : undefined} />
}

/**
 * The mark; with `label`, the name after it. The mark is for the eye: the name is in the text around it
 * or after it; with `titled`, where no text says it, the mark carries the name, and the grant, itself.
 * An agent of a known product is shown by the product's name (Claude Code), its own name in the grant.
 */
export function ActorBadge({ actor, size = 18, label = false, titled = false }: { actor: ActorMark | string; size?: Size; label?: boolean; titled?: boolean }) {
  const name = typeof actor === 'string' ? actor : actor.name
  const product = useAgentTitle(typeof actor !== 'string' && actor.kind === 'agent' ? name : '')
  const shown = product ?? name
  const tip = titled || shown !== name ? markWords(shown, actor) : undefined
  const mark =
    typeof actor !== 'string' && actor.kind === 'owner' ? (
      <Mark kind="owner" letters={tr`我`} size={size} tip={tip} />
    ) : (
      <NameMark name={name} kind={typeof actor === 'string' ? 'named' : 'agent'} size={size} tip={tip} />
    )
  if (!label) return mark
  return (
    <span className="actor-named">
      {mark}
      <span className="actor-name">{shown}</span>
    </span>
  )
}
