// 设置 › 名称和头像: the owner as this machine's pages show them, changed where they are shown. The
// picture is a row of its own: the picture, a small × that removes it, and a button that picks another
// with the system's panel. The name is a field, kept when it is left or with Return; left empty, it is 我
// again. Each change runs its owner command, whose answer is the notice.
import type { Block } from '@pneuma-base/kernel'
import { Upload, X } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { useEnv } from './env'
import { useOwner } from './owner'
import { ActorBadge } from './pieces/actor'
import { IN_SHELL, pickInShell } from './shell'
import { tr } from './tr'

const NAME_MAX = 40
// Counted in code points, as the command counts it; an input's maxLength counts UTF-16 units.
const clip = (name: string) => Array.from(name).slice(0, NAME_MAX).join('')

export function ProfileView({ block }: { block: Extract<Block, { kind: 'profile' }> }) {
  const { onAction } = useEnv()
  const me = useOwner()
  const id = useId()
  const { setName, resetName, setPicture, removePicture } = block.actions
  const [draft, setDraft] = useState(block.name ?? '')
  useEffect(() => setDraft(block.name ?? ''), [block.name])
  // Escape leaves the field without keeping what was typed.
  const dropped = useRef(false)

  const keep = () => {
    if (dropped.current) return void (dropped.current = false)
    const name = draft.trim()
    if (name === (block.name ?? '')) return setDraft(name)
    if (name !== '') return void onAction(setName, { name }, true)
    if (resetName !== null) void onAction(resetName, {}, true)
  }
  // In a browser the page cannot name a file of this machine: the action's own form asks for its path.
  const choose = async () => {
    if (!IN_SHELL) return void onAction(setPicture)
    const avatar = await pickInShell(false, true)
    if (avatar) await onAction(setPicture, { avatar }, true)
  }

  return (
    <ul className="card list profile">
      <li>
        <div className="min-w-0 flex-1">
          <div className="list-cell">{tr`头像`}</div>
          <p className="list-note">{tr`PNG、JPEG、GIF 或 WebP，最大 5 MB`}</p>
        </div>
        <span className="profile-picture">
          <ActorBadge actor={{ kind: 'owner', name: me.name ?? tr`我` }} size={40} />
          {removePicture !== null ? (
            <button type="button" className="profile-remove" aria-label={removePicture.label} data-tip={removePicture.label} onClick={() => void onAction(removePicture, {}, true)}>
              <X strokeWidth={2.25} aria-hidden />
            </button>
          ) : null}
        </span>
        <button type="button" className="btn btn-sm" onClick={() => void choose()}>
          <Upload strokeWidth={1.75} aria-hidden />
          {block.picture ? tr`更换` : tr`上传`}
        </button>
      </li>
      <li>
        <label className="min-w-0 flex-1" htmlFor={id}>
          <div className="list-cell">{tr`名称`}</div>
          <p className="list-note">{tr`页面上代替「我」显示`}</p>
        </label>
        <input
          id={id}
          className="field profile-name"
          value={draft}
          placeholder={tr`我`}
          spellCheck={false}
          autoComplete="off"
          onChange={(e) => setDraft((e.nativeEvent as InputEvent).isComposing ? e.target.value : clip(e.target.value))}
          onCompositionEnd={(e) => setDraft(clip(e.currentTarget.value))}
          onBlur={keep}
          onKeyDown={(e) => {
            // The key that confirms an input method's candidate is not the field's; WebKit sends it after the composition ends, as key code 229.
            if (e.nativeEvent.isComposing || e.keyCode === 229) return
            if (e.key === 'Enter') e.currentTarget.blur()
            if (e.key !== 'Escape') return
            dropped.current = true
            setDraft(block.name ?? '')
            e.currentTarget.blur()
          }}
        />
      </li>
    </ul>
  )
}
