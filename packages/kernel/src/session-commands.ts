import type { Provenance } from '@pneuma-base/sdk'
import { command, done, refused, type KernelCommand } from './kernel-command.js'
import type { LibraryCall } from './owner.js'
import { dispatchLaunch, launchOptions, setLaunchDefault, type LaunchIntent, type LaunchOption } from './session-launch.js'
import { launchOnce, withHandoff, type SessionReceipt } from './session-handoff.js'
import { launchPreferences } from './launch-preferences.js'
import { itemPath, workOf, workSubject, type Work } from './work-source.js'
import { tr } from './tr.js'

const access = { ownerOnly: true, askable: false, destructive: false } as const
const sourceFlag = { name: 'source', kind: 'value', hint: tr`来源记录` } as const
const targetFlag = { name: 'target', kind: 'value', hint: tr`客户端` } as const
const requestFlag = { name: 'request', kind: 'value', hint: tr`请求标识` } as const
const host = (call: LibraryCall) => ({ home: call.ctx.home, env: call.env, plugins: call.table })
const sourceOf = (call: LibraryCall, raw: string) => workOf(call.ctx, workSubject(call.ctx.library.root, raw))
const missing = () => tr`没有可定位的原工作记录。可以带着现有材料新建会话。`
const failed = (reason: string): SessionReceipt => ({ status: 'unavailable', target: null, reason })
const message = (error: unknown) => error instanceof Error ? error.message : String(error)

function resumeIntents(origin: Provenance): LaunchIntent[] {
  if (origin.kind !== 'agent-generated') return []
  // A client choice identifies a namespace, not which of two conflicting IDs in that namespace the owner meant.
  return origin.references.filter(ref => origin.references.filter(r => r.namespace === ref.namespace).length === 1)
    .map(ref => ({ kind: 'resume', ref, cwd: origin.cwd, machine: origin.machine }))
}
function startIntent(call: LibraryCall, cwd: string, prompt: string): LaunchIntent {
  return { kind: 'start', cwd, prompt, workspace: call.ctx.library.root }
}
function answer(receipt: SessionReceipt) {
  const label = receipt.target ?? ''
  const text = {
    unavailable: tr`无法打开会话。`,
    uncertain: tr`已尝试打开 ${label}，请在客户端确认。`,
    draft: tr`已将上下文交给 ${label} 作为草稿，请在客户端发送。`,
    dispatched: tr`已向 ${label} 发送打开请求，请在客户端查看。`,
    confirmed: tr`${label} 已确认打开会话。`,
  }[receipt.status]
  const line = [text, receipt.reason].filter(Boolean).join(' ')
  // Nothing opened is not done: the page says so as it says any refusal.
  return receipt.status === 'unavailable' ? refused('unavailable', line) : done(line, receipt)
}

/** `saved`: without a work, the client set as this machine's default, null while none is. */
async function choices(call: LibraryCall, work: Work | null) {
  const intents = work ? resumeIntents(work.provenance) : [startIntent(call, call.ctx.home, 'Read the selected handoff.')]
  const options = new Map<string, LaunchOption>()
  let preferred: string | null = null
  for (const intent of intents) {
    const list = await launchOptions(intent, host(call))
    preferred ??= list.selected
    for (const option of list.options) if (!options.get(option.id)?.available) options.set(option.id, option)
  }
  const saved = work ? null : (await launchPreferences(call.ctx.home)).global
  return { preferred, saved, options: [...options.values()] }
}

export const SESSION_COMMANDS: KernelCommand[] = [
  command({
    ...access, scope: 'library', name: 'session options', readOnly: true, summary: tr`列出可打开此工作的客户端`,
    params: { flags: [sourceFlag] },
    async run({ source }, call) {
      try {
        const result = await choices(call, source ? await sourceOf(call, source) : null)
        const reason = result.options.length === 0 ? missing() : ''
        return done(reason || tr`可用的会话客户端`, { ...result, reason })
      } catch (error) {
        return done(message(error), { options: [], preferred: null, saved: null, reason: message(error) })
      }
    },
  }),
  command({
    ...access, scope: 'library', name: 'session resume', summary: tr`继续原工作`, params: { flags: [{ ...sourceFlag, required: true }, targetFlag, requestFlag] },
    async run({ source, target, request }, call) {
      try {
        return answer(await launchOnce(call.ctx, request, { source, target }, async () => {
          const intents = resumeIntents((await sourceOf(call, source)).provenance)
          let receipt = failed(missing())
          for (const intent of intents) {
            if (target && !(await launchOptions(intent, host(call))).options.some(o => o.id === target)) continue
            receipt = await dispatchLaunch(intent, host(call), target ?? undefined)
            if (receipt.status !== 'unavailable') break
          }
          return receipt
        }))
      } catch (error) { return answer(failed(message(error))) }
    },
  }),
  command({
    ...access, scope: 'library', name: 'session new', summary: tr`用所选条目新建会话`,
    params: { flags: [sourceFlag, targetFlag, requestFlag, { name: 'paths', hint: tr`条目路径`, kind: 'list' }, { name: 'tokens', hint: tr`所选版本标识`, kind: 'list' }, { name: 'task', hint: tr`交给新会话的任务`, kind: 'value' }] },
    async run({ paths, tokens, task, source, target, request }, call) {
      try {
        if (tokens.length && paths.length !== tokens.length) return answer(failed(tr`路径和版本标识的数量不同，请重新选择。`))
        const selected = paths.map((raw, i) => ({ path: itemPath(call.ctx.library.root, raw), ...(tokens[i] ? { token: tokens[i] } : {}) }))
        return answer(await launchOnce(call.ctx, request, { paths, tokens, task, source, target }, async () => {
          const work = source ? await sourceOf(call, source) : null
          const available = await choices(call, null)
          const option = available.options.find(o => o.id === (target ?? available.preferred))
          if (!option?.available) return failed(option?.reason ?? tr`本机没有可用于新建会话的客户端。`)
          return withHandoff(call.ctx, selected, work, task, (cwd, prompt) => dispatchLaunch(startIntent(call, cwd, prompt), host(call), target ?? undefined))
        }))
      } catch (error) { return answer(failed(message(error))) }
    },
  }),
  command({
    ...access, scope: 'library', name: 'session default', summary: tr`设置本机默认的会话客户端`,
    params: { flags: [sourceFlag, targetFlag, { name: 'reset', kind: 'boolean', hint: tr`恢复默认设置` }] },
    async run({ source, target, reset }, call) {
      try {
        const chosen = reset || target === 'default' ? null : target
        const work = source ? await sourceOf(call, source) : null
        const intents = work ? resumeIntents(work.provenance) : []
        const matches = []
        for (const intent of intents) {
          if (intent.kind === 'resume' && (!chosen || (await launchOptions(intent, host(call))).options.some(o => o.id === chosen))) matches.push(intent.ref.namespace)
        }
        if (source && matches.length !== 1) return answer(failed(tr`无法确定此偏好对应的来源类型。`))
        await setLaunchDefault(host(call), chosen, matches[0])
        return done(tr`已保存本机的客户端偏好。`, { target: chosen })
      } catch (error) { return answer(failed(message(error))) }
    },
  }),
]
