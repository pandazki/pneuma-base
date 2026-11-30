import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { alone, writeAtomic } from './machine-files.js'
import { OPEN_NAMESPACE } from './provenance-rules.js'
import { tr } from './tr.js'

type Preferences = { global: string | null; harnesses: Record<string, string> }
const SELECTOR = /^[a-z][a-z0-9-]{0,40}(?:\.[a-z][a-z0-9-]{0,40})?$/
const GLOBALS = new Set(['orca'])
const site = (home: string) => join(home, 'launch')

export async function launchPreferences(home: string): Promise<Preferences> {
  try {
    const data: unknown = JSON.parse(await readFile(join(site(home), 'preferences.json'), 'utf8'))
    if (data === null || typeof data !== 'object' || !('global' in data) || !('harnesses' in data) || data.harnesses === null || typeof data.harnesses !== 'object') return { global: null, harnesses: {} }
    return {
      global: typeof data.global === 'string' && SELECTOR.test(data.global) ? data.global : null,
      harnesses: Object.fromEntries(Object.entries(data.harnesses).filter(([key, value]) => OPEN_NAMESPACE.test(key) && typeof value === 'string' && SELECTOR.test(value))),
    }
  } catch {
    return { global: null, harnesses: {} }
  }
}

export async function writeLaunchDefault(home: string, target: string | null, namespace: string | undefined, known: ReadonlySet<string>): Promise<void> {
  if (target !== null && (!SELECTOR.test(target) || (!known.has(target) && !(namespace === undefined && GLOBALS.has(target))))) throw new Error(tr`未知的启动目标。`)
  if (namespace !== undefined && !OPEN_NAMESPACE.test(namespace)) throw new Error(tr`来源命名空间无效。`)
  const dir = site(home)
  await alone(join(dir, 'preferences.lock'), async () => {
    const prefs = await launchPreferences(home)
    if (namespace === undefined) prefs.global = target
    else if (target === null) delete prefs.harnesses[namespace]
    else prefs.harnesses[namespace] = target
    await writeAtomic(join(dir, 'preferences.json'), JSON.stringify(prefs) + '\n', dir)
  })
}
