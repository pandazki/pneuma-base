// How the pages of this machine show the owner (owner-profile.ts): their name and picture, set and reset
// from the settings page or the command line.
import type { Block } from '@pneuma-base/sdk'
import { command, done, refused, type KernelCommand } from './kernel-command.js'
import { OWNER_NAME_MAX, ownerProfile, setOwnerAvatar, setOwnerName } from './owner-profile.js'
import { kernelAction } from './view-parts.js'
import { tr } from './tr.js'

const access = { ownerOnly: true, askable: false, destructive: false } as const
const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

export const PROFILE_COMMANDS: KernelCommand[] = [
  command({
    ...access,
    scope: 'machine',
    name: 'profile set',
    summary: tr`设置本机页面上所有者的名称或头像`,
    params: {
      flags: [
        { name: 'name', kind: 'value', hint: tr`名称，代替页面上的「我」，最多 ${OWNER_NAME_MAX} 个字符` },
        { name: 'avatar', kind: 'value', hint: tr`头像图片（PNG、JPEG、GIF 或 WebP，最大 5 MB）`, pick: 'local-file' },
      ],
    },
    async run({ name, avatar }, call) {
      const named = name?.trim() ?? null
      if (named === null && avatar === null) return refused('usage', tr`请指定 --name 或 --avatar。`)
      if (named !== null && (named === '' || [...named].length > OWNER_NAME_MAX)) return refused('usage', tr`名称须为 1 到 ${OWNER_NAME_MAX} 个字符。`)
      try {
        if (avatar !== null) await setOwnerAvatar(call.ctx.home, avatar)
        if (named !== null) await setOwnerName(call.ctx.home, named)
      } catch (error) {
        return refused('usage', message(error))
      }
      return done(named !== null && avatar !== null ? tr`已设置名称和头像。` : named !== null ? tr`已设置名称：${named}。` : tr`已设置头像。`)
    },
  }),
  command({
    ...access,
    scope: 'machine',
    name: 'profile reset',
    summary: tr`恢复本机页面上所有者的默认名称或头像`,
    params: {
      flags: [
        { name: 'name', kind: 'boolean', hint: tr`恢复为「我」` },
        { name: 'avatar', kind: 'boolean', hint: tr`恢复为默认头像` },
      ],
    },
    async run({ name, avatar }, call) {
      const both = !name && !avatar
      if (name || both) await setOwnerName(call.ctx.home, null)
      if (avatar || both) await setOwnerAvatar(call.ctx.home, null)
      return done(both ? tr`已恢复默认名称和头像。` : name ? tr`已恢复默认名称。` : tr`已恢复默认头像。`)
    },
  }),
]

/** The settings page's first section: how the pages of this machine show the owner, and the ways to change it. */
export async function profileSection(home: string): Promise<Block> {
  const { name, avatar } = await ownerProfile(home)
  return {
    kind: 'section',
    title: tr`名称和头像`,
    note: null,
    about: tr`页面上代替「我」显示，只在本机。`,
    count: null,
    blocks: [
      {
        kind: 'list',
        items: [
          {
            cell: { text: name ?? tr`我`, actor: { kind: 'owner', name: name ?? tr`我` } },
            note: name === null ? tr`默认名称` : null,
            actions: [
              { ...kernelAction('profile set', tr`设置名称`, { fixed: { avatar: false }, values: name === null ? {} : { name } }), as: 'menu' },
              { ...kernelAction('profile set', avatar === null ? tr`选择头像…` : tr`更换头像…`, { fixed: { name: false } }), as: 'menu' },
              ...(name === null ? [] : [{ ...kernelAction('profile reset', tr`恢复默认名称`, { fixed: { name: true, avatar: false } }), as: 'menu' as const }]),
              ...(avatar === null ? [] : [{ ...kernelAction('profile reset', tr`移除头像`, { fixed: { avatar: true, name: false } }), as: 'menu' as const }]),
            ],
          },
        ],
      },
    ],
    actions: [],
  }
}
