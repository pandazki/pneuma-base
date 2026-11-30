import { isFailure, type LibraryPath, type PluginContext } from '@pneuma-base/kernel'
import { isWorkManifest } from './work-manifest.js'

export async function jsonFile(ctx: PluginContext, path: string) {
  const read = await ctx.tools.storage.read(path, { length: 4 * 1024 * 1024 })
  if (isFailure(read) || !read.data || read.data.length < read.size) return null
  try { const data: unknown = JSON.parse(new TextDecoder().decode(read.data)); return { data, token: read.token } } catch { return null }
}

export async function workAt(ctx: PluginContext, path: LibraryPath) {
  if (!path.endsWith('.pneuma-skills') || ctx.tools.regionOf(path) === 'kernel') return null
  if ((await ctx.tools.what([path]))[0]?.kind !== 'bundle') return null
  const f = await jsonFile(ctx, `${path}/work.json`)
  return f && isWorkManifest(f.data) ? { work: f.data, revision: f.token } : null
}
