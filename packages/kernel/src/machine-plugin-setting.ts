// A plugin's durable preferences for one library on this machine, separate from its disposable cache.
import { createHash } from 'node:crypto'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pluginName, type PluginName } from '@pneuma-base/sdk'
import { alone, writeAtomic } from './machine-files.js'

export function machinePluginSetting(home: string, plugin: PluginName, libraryId: string) {
  const directory = join(home, 'plugin-settings', pluginName(plugin), createHash('sha256').update(libraryId).digest('hex'))
  const filename = 'settings.json'
  const path = join(directory, filename)
  async function read(): Promise<unknown> {
    try { return JSON.parse(await readFile(path, 'utf8')) }
    catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null
      throw error
    }
  }
  return {
    directory, filename, read,
    async update<T>(change: (current: unknown) => T): Promise<T> {
      await mkdir(directory, { recursive: true, mode: 0o700 })
      return alone(join(directory, 'settings.lock'), async () => {
        const current = await read()
        const before = JSON.stringify(current)
        const next = change(current)
        const text = JSON.stringify(next)
        if (text !== before) await writeAtomic(path, text + '\n', directory)
        return next
      })
    },
  }
}
