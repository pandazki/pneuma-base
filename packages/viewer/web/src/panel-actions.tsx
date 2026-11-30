// Actions as the app's small panels run them (tray.tsx, desk.tsx): each in a notice of its own, after
// its dialog when it has inputs to fill or asks to be confirmed; the panel asks anew once it is done.
import type { Action } from '@pneuma-base/kernel'
import { useCallback, useRef, useState, type ReactNode } from 'react'
import { api } from './api'
import { ActionDialog, perform } from './chrome'
import { usePresence } from './controls'
import type { BlockEnv, Done } from './env'
import { Toaster, useToasts } from './toasts'

export function usePanelActions(refresh: () => void): { onAction: BlockEnv['onAction']; view: ReactNode } {
  const [pending, setPending] = useState<{ id: number; action: Action; resolve(done: Done | null): void } | null>(null)
  const asked = useRef(0)
  const toasts = useToasts()
  const { busy, settle, report } = toasts

  const run = useCallback(
    async (action: Action, values: Record<string, string>, confirmed: boolean): Promise<Done> => {
      const id = busy(action.label)
      let done: Done
      try {
        const reply = await perform(action, values, confirmed, (progress, pass) => report(id, progress, () => void api.stop(pass).catch(() => undefined)))
        settle(id, reply.tone, reply.text)
        done = { tone: reply.tone, text: reply.text }
      } catch (error) {
        const text = error instanceof Error ? error.message : String(error)
        settle(id, 'bad', text)
        done = { tone: 'bad', text }
      }
      refresh()
      return done
    },
    [busy, settle, report, refresh],
  )
  const onAction = useCallback(
    (action: Action, values: Record<string, string> = {}, filled = false): Promise<Done | null> =>
      (action.inputs.length > 0 && !filled) || action.confirm !== null ? new Promise((resolve) => setPending({ id: ++asked.current, action, resolve })) : run(action, values, false),
    [run],
  )
  const dialog = usePresence(pending, 200)

  const view = (
    <>
      {dialog.shown ? (
        <ActionDialog
          key={dialog.shown.id}
          action={dialog.shown.action}
          leaving={dialog.leaving}
          onCancel={() =>
            setPending((p) => {
              p?.resolve(null)
              return null
            })
          }
          onSubmit={(values) => {
            if (!pending) return
            const { action, resolve } = pending
            setPending(null)
            void run(action, values, action.confirm !== null).then(resolve)
          }}
        />
      ) : null}
      <Toaster toasts={toasts} />
    </>
  )
  return { onAction, view }
}
