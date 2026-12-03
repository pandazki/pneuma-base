// The owner's permanent delete of one item. ARCHITECTURE.md「找、看、说、查、归档」, 删除.
import { dropEmptyParents } from './archive.js'
import { enclosingBundle, whatIsOne } from './items.js'
import { command, done, refused } from './kernel-command.js'
import { parseLibraryPath, regionOf } from './paths.js'
import { eachPlugin } from './pipeline.js'
import { storageOf } from './storage.js'
import { tr } from './tr.js'
import { isFailure } from '@pneuma-base/sdk'

/**
 * Deletes one item, a file or a bundle, from the library or from `_archive/`, then tells each plugin's
 * onPurged, as `archive purge` does. A file inside a bundle goes only with its bundle. The answer's
 * data names the library path it deleted.
 */
export const deleteCommand = command({
  name: 'delete',
  act: { kind: 'removed', object: 'path' },
  summary: tr`永久删除一个条目`,
  params: { positional: [{ name: 'path', hint: tr`库内路径：文件或带标记的目录，可以是已归档的`, required: true, pick: 'item' }] },
  destructive: true,
  ownerOnly: true,
  scope: 'library',
  async run({ path: input }, call) {
    const { root } = call.ctx.library
    const path = parseLibraryPath(root, input)
    if (path === null) return refused('outside-library', tr`${input} 不在资料库中。`)
    const region = regionOf(path)
    if (region !== 'content' && region !== 'archive') return refused('not-an-item', tr`${path} 不是资料库中的条目。`)
    const store = storageOf(root)
    const bundle = await enclosingBundle(store, path)
    if (bundle !== null) return refused('inside-bundle', tr`${path} 位于条目 ${bundle} 之中，只能删除整个 ${bundle}。`)
    const at = await whatIsOne(store, path)
    if (at.failed === 'noise') return refused('ignored', tr`${path} 在忽略规则之内，不是资料库中的条目。`)
    if ((at.kind !== 'file' && at.kind !== 'bundle') || at.entry === null) return refused('no-such-item', tr`${path} 上没有条目。`)
    const removed = await store.remove(path, at.entry.token ?? '')
    if (isFailure(removed)) return refused('busy', tr`${path} 正在被修改，未删除：${removed.reason}`)
    if (region === 'archive') await dropEmptyParents(store, path)
    const heard = await eachPlugin(call.ctx, (plugin, pctx) => plugin.onPurged?.([path], pctx))
    return done(tr`已删除 ${path}。`, { paths: [path] }, undefined, heard.problems)
  },
})
