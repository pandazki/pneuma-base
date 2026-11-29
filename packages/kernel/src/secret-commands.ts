// The secret commands, owner-only and of this machine: set, list and remove a plugin's secrets, kept
// under $PNEUMA_BASE_HOME and in no library (ARCHITECTURE.md「资料库外的插件与缓存」).
import { command, done, refused, type KernelCommand } from './kernel-command.js'
import type { OwnerCall } from './owner.js'
import { PLUGIN } from './plugin-commands.js'
import { whyNotLoaded } from './plugin-table.js'
import { readSecret, removeSecret, SECRET_LIMIT, secretNames, secretsDir, writeSecret } from './secrets.js'
import { SECRET_NAME, type SecretDecl } from '@pneuma-base/sdk'
import { tr } from './tr.js'

export const SECRET_COMMANDS: readonly KernelCommand[] = [
  command({
    name: 'secret set',
    act: { kind: 'set', object: 'name' },
    summary: tr`在本机为插件设置密钥；值从标准输入读取，或在终端中以不回显方式输入`,
    params: { positional: [PLUGIN, { name: 'name', hint: tr`密钥名称`, required: true, pattern: SECRET_NAME.source }] },
    destructive: false,
    ownerOnly: true,
    setup: true,
    // The value is the owner's own to give, in person.
    askable: false,
    scope: 'machine',
    async run({ plugin, name }, call) {
      const declared = await declaredSecrets(call, plugin)
      if (typeof declared === 'string') return refused('unknown-plugin', declared)
      if (!declared.some((s) => s.name === name)) {
        const text =
          declared.length === 0
            ? tr`插件 ${plugin} 未声明名为 ${name} 的密钥；该插件不使用密钥。`
            : tr`插件 ${plugin} 未声明名为 ${name} 的密钥；该插件使用的密钥：${declared.map((s) => s.name).join(tr`、`)}。`
        return refused('undeclared-secret', text)
      }
      const value = (await call.readSecret?.(tr`插件 ${plugin} 的密钥 ${name}（输入时不显示）：`)) ?? null
      if (value === null || value === '') return refused('no-value', tr`未读取到值，未做任何修改。从标准输入提供，例如 printf %s "$TOKEN" | pneuma-base secret set …；或在终端中按提示输入。`)
      if (Buffer.byteLength(value) > SECRET_LIMIT) return refused('too-long', tr`密钥最长 ${SECRET_LIMIT / 1024} KB，未做任何修改。`)
      const had = (await readSecret(call.ctx.home, plugin, name)) !== null
      await writeSecret(call.ctx.home, plugin, name, value)
      const where = secretsDir(call.ctx.home, plugin)
      const text = had
        ? tr`已更换插件 ${plugin} 的密钥 ${name}。密钥仅保存在本机（${where}），不写入任何资料库，也不会同步。`
        : tr`已设置插件 ${plugin} 的密钥 ${name}。密钥仅保存在本机（${where}），不写入任何资料库，也不会同步。`
      return done(text, { plugin, name, replaced: had })
    },
  }),
  command({
    name: 'secret list',
    summary: tr`列出插件在本机已设置的密钥，仅列名称`,
    params: { positional: [PLUGIN] },
    destructive: false,
    ownerOnly: true,
    readOnly: true,
    scope: 'machine',
    async run({ plugin }, call) {
      const set = await secretNames(call.ctx.home, plugin)
      const known = await declaredSecrets(call, plugin)
      const declared = (typeof known === 'string' ? [] : known).map((s) => ({ ...s, set: set.includes(s.name) }))
      const unset = (optional: boolean) => declared.filter((s) => !s.set && (s.optional === true) === optional).map((s) => s.name)
      const lines = [set.length === 0 ? tr`插件 ${plugin} 在本机未设置密钥。` : tr`插件 ${plugin} 已设置的密钥：${set.join(tr`、`)}`]
      if (unset(false).length > 0) lines.push(tr`必需、未设置：${unset(false).join(tr`、`)}`)
      if (unset(true).length > 0) lines.push(tr`可选、未设置：${unset(true).join(tr`、`)}`)
      return done(lines.join('\n'), { plugin, set, declared })
    },
  }),
  command({
    name: 'secret remove',
    act: { kind: 'removed', object: 'name' },
    summary: tr`删除插件在本机的密钥`,
    params: { positional: [PLUGIN, { name: 'name', hint: tr`密钥名称`, required: true, pattern: SECRET_NAME.source }] },
    destructive: false,
    ownerOnly: true,
    setup: true,
    scope: 'machine',
    async run({ plugin, name }, call) {
      const had = await removeSecret(call.ctx.home, plugin, name)
      return done(had ? tr`已删除插件 ${plugin} 的密钥 ${name}。` : tr`插件 ${plugin} 在本机未设置密钥 ${name}。`, { plugin, name, removed: had })
    },
  }),
]

/** The secrets a plugin of this machine declares; or, when this machine has no such plugin, why. */
async function declaredSecrets(call: OwnerCall, plugin: string): Promise<readonly SecretDecl[] | string> {
  const p = call.table.get(plugin)
  if (p) return p.secrets ?? []
  const why = await whyNotLoaded(call.ctx.home, plugin)
  return why === null ? tr`插件 ${plugin} 不存在。可用插件：${[...call.table.keys()].join(tr`、`) || tr`无`}` : tr`插件 ${plugin} 加载失败：${why}`
}
