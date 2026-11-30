// The kernel's own owner commands, as data shaped like a plugin's OwnerCommand. ARCHITECTURE.md「命令表」.
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { agentCommands } from './agent-commands.js'
import { skillText } from './cognition.js'
import { typedDir, writeAtomic } from './machine-files.js'
import { ensureLauncher, launcherInstall } from './launcher.js'
import { storageOf } from './storage.js'
import { itemsUnder } from './items.js'
import { GRANT_NAME, readGrantFile, removeGrantFile, writeGrantFile } from './grants.js'
import { command, done, refused, type KernelCommand } from './kernel-command.js'
import { deleteCommand } from './delete-command.js'
import { saveConfig } from './library.js'
import { ARCHIVE_DIR, parseLibraryPath, regionOf } from './paths.js'
import { eachPlugin } from './pipeline.js'
import { codexHint } from './products.js'
import { IGNORE_COMMANDS } from './ignore-commands.js'
import { PAIR_COMMANDS } from './pair-commands.js'
import { PLUGIN_LIBRARY_COMMANDS, PLUGIN_MACHINE_COMMANDS } from './plugin-commands.js'
import { REQUEST_COMMANDS } from './request-commands.js'
import { PROFILE_COMMANDS } from './profile-commands.js'
import { SESSION_COMMANDS } from './session-commands.js'
import { SECRET_COMMANDS } from './secret-commands.js'
import { STORAGE_COMMANDS } from './storage-commands.js'
import { isDescribed, isFailure, type Grant, type GrantId } from '@pneuma-base/sdk'
import { tr } from './tr.js'

export type { Outcome } from './kernel-command.js'

const grantCreate = command({
  name: 'grant create',
  act: { kind: 'granted', object: 'name' },
  summary: tr`新建授权：授权对象、区域、只读或读写`,
  params: {
    positional: [{ name: 'name', hint: tr`授权名称`, required: true, pattern: GRANT_NAME.source }],
    flags: [
      { name: 'agent', hint: tr`授权对象`, kind: 'value', required: true },
      { name: 'area', hint: tr`子文件夹`, kind: 'value', pick: 'folder' },
      { name: 'read-only', hint: tr`只读`, kind: 'boolean' },
    ],
  },
  destructive: false,
  ownerOnly: true,
  scope: 'library',
  async run({ name, agent, area: areaInput, 'read-only': readOnly }, call) {
    const { library } = call.ctx
    let area: Grant['area'] = null
    if (areaInput !== null) {
      const parsed = parseLibraryPath(library.root, areaInput)
      if (parsed === null || regionOf(parsed) !== 'content') return refused('bad-area', tr`区域必须是资料库中的子文件夹：${areaInput}`)
      area = parsed
    }
    const local = await readGrantFile(call.ctx.home, name)
    if (local && local.library !== library.root) return refused('grant-name-taken', tr`本机已有名为 ${name} 的授权，指向另一个资料库：${local.library}`)
    const existing = library.config.grants.find((g) => g.name === name)
    if (existing && (existing.agent !== agent || existing.area !== area || existing.readOnly !== readOnly)) {
      return refused('grant-exists', tr`此资料库已有名为 ${name} 的授权，授权对象为 ${existing.agent}。请先撤销再新建。`)
    }
    // Creating the same grant again keeps its id and rewrites the local copy.
    const grant: Grant = existing ?? { id: randomUUID() as GrantId, name, agent, area, readOnly }
    const saved = existing ? { library, problems: [] } : await saveConfig(library.root, { ...library.config, grants: [...library.config.grants, grant] }, call.table, call.ctx)
    const file = await writeGrantFile(call.ctx.home, { name: grant.name, library: library.root, grant: grant.id })
    return done(tr`已新建授权 ${grant.name}，授权对象为 ${grant.agent}。本机副本：${file}`, { grant, file }, saved.library, saved.problems)
  },
})

const grantRevoke = command({
  name: 'grant revoke',
  act: { kind: 'revoked', object: 'name' },
  summary: tr`撤销授权`,
  params: { positional: [{ name: 'name', hint: tr`授权名称`, required: true }] },
  destructive: false,
  ownerOnly: true,
  scope: 'library',
  async run({ name }, call) {
    const { library } = call.ctx
    const grant = library.config.grants.find((g) => g.name === name)
    if (!grant) return refused('no-such-grant', tr`此资料库没有名为 ${name} 的授权`)
    const saved = await saveConfig(library.root, { ...library.config, grants: library.config.grants.filter((g) => g.id !== grant.id) }, call.table, call.ctx)
    const local = await readGrantFile(call.ctx.home, name)
    if (local?.library === library.root) await removeGrantFile(call.ctx.home, name)
    return done(tr`已撤销授权 ${name}。`, { grant }, saved.library, saved.problems)
  },
})

const skillInstall = command({
  name: 'skill install',
  act: { kind: 'installed', object: 'grant' },
  summary: tr`为 Agent 产品写入指向资料库说明的技能`,
  params: {
    positional: [{ name: 'grant', hint: tr`授权名称`, required: true }],
    flags: [
      { name: 'agent', hint: tr`Agent 产品`, kind: 'value' },
      { name: 'dir', hint: tr`技能目录`, kind: 'value', required: true, pick: 'local-folder' },
    ],
  },
  destructive: false,
  ownerOnly: false,
  scope: 'library',
  /** Writes `<dir>/pneuma-base-<grant>/SKILL.md`. A relative `--dir` is taken from the caller's working directory; `~` is the home directory. */
  async run({ grant: grantName, agent: agentInput, dir }, call) {
    const { library } = call.ctx
    const grant = library.config.grants.find((g) => g.name === grantName)
    if (!grant) return refused('no-such-grant', tr`此资料库没有名为 ${grantName} 的授权`)
    const agent = agentInput ?? grant.agent
    const folder = join(typedDir(dir, call.ctx.session.cwd), `pneuma-base-${grant.name}`)
    const file = join(folder, 'SKILL.md')
    const { launcher } = await ensureLauncher(call.ctx.home, call.env)
    await writeAtomic(file, skillText(grant.name, library.root, launcher.path), folder)
    const text = tr`已为 ${agent} 写入技能：${file}`
    if (agent !== 'codex' && !agent.startsWith('codex-')) return done(text, { file })
    const hint = codexHint(library.root)
    return done(`${text}\n${hint}`, { file, hint })
  },
})

export const KERNEL_COMMANDS: readonly KernelCommand[] = [
  grantCreate,
  grantRevoke,
  ...PLUGIN_LIBRARY_COMMANDS,
  skillInstall,
  command({
    name: 'archive purge',
    act: { kind: 'removed', name: tr`归档` },
    summary: tr`清空归档`,
    params: {},
    destructive: true,
    ownerOnly: true,
    scope: 'library',
    /** Deletes everything in `_archive/`, then tells each plugin's onPurged. The answer's data names the library paths it deleted. */
    async run(_values, call) {
      const store = storageOf(call.ctx.library.root)
      for (let tries = 0; ; tries++) {
        const [there] = await store.glance([ARCHIVE_DIR])
        if (there === undefined || !isDescribed(there) || there.kind !== 'dir') return done(tr`暂无归档条目。`, { removed: 0, paths: [] })
        const paths = (await itemsUnder(store, ARCHIVE_DIR)).map((t) => t.path)
        const removed = await store.remove(ARCHIVE_DIR, there.token ?? '')
        if (isFailure(removed)) {
          if (removed.reason === 'refused' && tries < 3) continue
          return refused('busy', tr`归档目录正在被修改，未清空：${removed.reason}`)
        }
        const heard = paths.length === 0 ? { problems: [] } : await eachPlugin(call.ctx, (plugin, pctx) => plugin.onPurged?.(paths, pctx))
        return done(tr`已清空归档，删除 ${paths.length} 个条目。`, { removed: paths.length, paths }, undefined, heard.problems)
      }
    },
  }),
  deleteCommand,
  ...PLUGIN_MACHINE_COMMANDS,
  ...SESSION_COMMANDS,
  ...PROFILE_COMMANDS,
  ...SECRET_COMMANDS,
  ...agentCommands({ grantCreate, grantRevoke, skillInstall }),
  launcherInstall,
  ...REQUEST_COMMANDS,
  ...PAIR_COMMANDS,
  ...IGNORE_COMMANDS,
  ...STORAGE_COMMANDS,
]
