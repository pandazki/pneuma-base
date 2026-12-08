import { validOpenId } from '@pneuma-base/kernel'

/** Paths in the copied work are relative to content/. Neither metadata nor a page can name another item. */
export const safeAssetPath = (path: string) => path.length > 0 && path.length <= 4096 && ![...path].some(c => c === '\\' || c < ' ' || c.charCodeAt(0) === 127) && path.split('/').every(part => part !== '' && part !== '.' && part !== '..' && !part.startsWith('.'))

export interface WorkManifest {
  version: 1
  sessionKey: string
  title: string
  mode: string
  backend?: string
  codexThreadId?: string
  description?: string
  project?: string
  entryFile?: string
  contentSet?: string
  contentRoot?: string
  sessionTitle?: string
  createdAt?: string
  sourceSessionId?: string
  slideWidth?: number
  slideHeight?: number
  thumbnail?: string
  handoff?: { intent?: string; summary?: string; sourceMode?: string; suggestedFiles?: string[]; keyDecisions?: string[] }
  archive?: { file: 'originals.tar'; files: number }
  files: string[]
  /** What Skills' own deploy would send to a host, in publish/: index.html and the files beside it, sorted. */
  publish?: string[]
}

export function skillsReference(work: Pick<WorkManifest, 'sessionKey' | 'createdAt'>) {
  return { namespace: 'pneuma-skills/session', id: work.createdAt ? work.sessionKey + '.' + Date.parse(work.createdAt) : work.sessionKey }
}
export const isWebcraftSite = (work: WorkManifest) => work.mode === 'webcraft' && work.files.some(file => /\.html?$/i.test(file))

export const record = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every(v => typeof v === 'string')
const optional = (value: unknown) => value === undefined || typeof value === 'string'
const dimension = (value: unknown) => value === undefined || (typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 16384)

export function isWorkManifest(value: unknown): value is WorkManifest {
  if (!record(value) || value.version !== 1 || typeof value.sessionKey !== 'string' || !/^[a-f0-9]{64}$/.test(value.sessionKey)
    || typeof value.title !== 'string' || typeof value.mode !== 'string' || !strings(value.files) || !value.files.every(safeAssetPath)) return false
  if (![value.backend, value.description, value.project, value.contentSet, value.sessionTitle, value.createdAt, value.sourceSessionId].every(optional)
    || !dimension(value.slideWidth) || !dimension(value.slideHeight) || (value.thumbnail !== undefined && value.thumbnail !== 'thumbnail.png')) return false
  if (value.codexThreadId !== undefined && (value.backend !== 'codex' || typeof value.codexThreadId !== 'string' || !validOpenId(value.codexThreadId, 'uuid'))) return false
  if (value.contentRoot !== undefined && (typeof value.contentRoot !== 'string' || !safeAssetPath(value.contentRoot))) return false
  if (value.entryFile !== undefined && (typeof value.entryFile !== 'string' || !value.files.includes(value.entryFile))) return false
  if (value.publish !== undefined && (!strings(value.publish) || !value.publish.every(safeAssetPath) || !value.publish.includes('index.html'))) return false
  const archive = value.archive
  if (archive !== undefined && (!record(archive) || archive.file !== 'originals.tar' || typeof archive.files !== 'number'
    || !Number.isSafeInteger(archive.files) || archive.files < value.files.length)) return false
  const h = value.handoff
  return h === undefined || (record(h) && [h.intent, h.summary, h.sourceMode].every(optional)
    && (h.suggestedFiles === undefined || strings(h.suggestedFiles)) && (h.keyDecisions === undefined || strings(h.keyDecisions)))
}
