import type { Context, Fingerprint, LibraryPath, PluginName, Provenance, WorkSubject } from '@pneuma-base/sdk'
import { eachPlugin } from './pipeline.js'
import { parseLibraryPath, regionOf } from './paths.js'
import { provenanceHistoryForPath, recordedProvenanceForPath } from './provenance.js'
import { tr } from './tr.js'

export function itemPath(root: string, raw: string): LibraryPath {
  const path = parseLibraryPath(root, raw)
  if (!path || path !== raw || regionOf(path) === 'kernel' || raw.includes('\0')) throw new Error(tr`无效的条目路径：${raw}`)
  return path
}

export function workSubject(root: string, raw: string): WorkSubject {
  if (raw.startsWith('path:')) return { kind: 'item', path: itemPath(root, raw.slice(5)) }
  if (raw.startsWith('scene:') && raw.length > 6 && raw.length <= 4096) return { kind: 'scene', id: raw.slice(6) }
  if (raw.startsWith('revision:')) {
    const pair: unknown = JSON.parse(raw.slice(9))
    if (Array.isArray(pair) && pair.length === 2 && typeof pair[0] === 'string' && typeof pair[1] === 'string' && pair[1]) {
      return { kind: 'item', path: itemPath(root, pair[0]), at: pair[1] }
    }
  }
  throw new Error(tr`无法识别这条来源记录。`)
}

export type Work = {
  subject: WorkSubject
  provenance: Provenance
  paths: LibraryPath[]
  evidence: string[]
  fingerprint?: Fingerprint
  retained?: { plugin: PluginName; place: string }
  version?: string
}

export async function workOf(ctx: Context, subject: WorkSubject): Promise<Work> {
  const heard = await eachPlugin(ctx, (plugin, pctx) => plugin.onWorkContext?.(subject, pctx))
  const rows = heard.values.map(row => row.value)
  const current = subject.kind === 'item' && !subject.at ? await recordedProvenanceForPath(ctx, subject.path) : null
  const history = subject.kind === 'item' && (subject.at || current === null && !rows.length) ? await provenanceHistoryForPath(ctx, subject.path) : []
  const matches = subject.kind === 'item' && subject.at ? history.filter(v => v.at === subject.at || v.id === subject.at) : history.slice(0, 1)
  const version = matches.length === 1 ? matches[0] : undefined
  const provenance = current ?? version?.provenance ?? rows.find(row => row.provenance && row.provenance.kind !== 'unknown')?.provenance ?? { kind: 'unknown' }
  const retained = heard.values.find(row => row.value.retained && row.value.fingerprint)
  const fingerprint = version?.fingerprint ?? retained?.value.fingerprint ?? rows.find(row => row.fingerprint)?.fingerprint
  return {
    subject, provenance,
    paths: subject.kind === 'item' ? [subject.path] : [...new Set(rows.flatMap(row => row.paths))],
    evidence: [...new Set(rows.flatMap(row => row.evidence ?? []))].slice(0, 32).map(line => line.slice(0, 2000)),
    ...(version ? { version: version.id } : {}),
    ...(fingerprint ? { fingerprint } : {}),
    ...(retained?.value.retained && fingerprint === retained.value.fingerprint ? { retained: { plugin: retained.plugin, place: retained.value.retained } } : {}),
  }
}
