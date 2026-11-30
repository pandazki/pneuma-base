// Only the Skills registry, its registered workspaces and private staging directories are accessed here.
import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { constants, createReadStream, createWriteStream } from 'node:fs'
import { lstat, mkdir, open, readdir, realpath, rename, unlink, utimes, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, extname, isAbsolute, join, posix, relative, resolve, sep } from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'
import { fingerprintOfManifest, ITEM_FILES, validOpenId } from '@pneuma-base/kernel'
import { gallerySources } from './gallery.js'
import type { Fingerprint } from '@pneuma-base/kernel'
import type { WorkManifest } from './work-manifest.js'

const run = promisify(execFile)
const sha256 = (data: string) => createHash('sha256').update(data).digest('hex')
const safeName = (name: string) => name.length > 0 && !name.startsWith('.') && !name.includes('/') && !name.includes('\\') &&
  Array.from(name).every(c => c.charCodeAt(0) >= 32 && c.charCodeAt(0) !== 127)
const sorted = (paths: Iterable<string>) => [...paths].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)))
const missing = (error: unknown) => error instanceof Error && 'code' in error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')
const within = (path: string, root: string) => path === root || path.startsWith(root + sep)
function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? Object.fromEntries(Object.entries(value)) : {}
}
function field(data: Record<string, unknown>, name: string): string | undefined {
  const value = data[name]
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, 4096) : undefined
}
async function jsonFile(path: string, maxBytes: number): Promise<unknown> {
  try {
    const info = await lstat(path)
    if (!info.isFile() || info.size > maxBytes) return undefined
    const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW)
    try { return JSON.parse(await file.readFile('utf8')) } finally { await file.close() }
  } catch (error) {
    if (missing(error)) return undefined
    throw error
  }
}

// A draft manifest or an optional piece of session context may be mid-write. Its bytes
// remain part of the work; the next change can supply its title or other metadata.
async function optionalJson(path: string, maxBytes: number) {
  try { return await jsonFile(path, maxBytes) } catch (error) { if (error instanceof SyntaxError) return undefined; throw error }
}

function firstPrompt(history: unknown): string | undefined {
  if (!Array.isArray(history)) return undefined
  for (const item of history) {
    const msg = record(item)
    if (msg.type !== 'user_message' && msg.role !== 'user') continue
    const content = msg.content
    const text = typeof content === 'string' ? content : Array.isArray(content)
      ? content.map(record).find(block => block.type === 'text' && typeof block.text === 'string')?.text : null
    if (typeof text !== 'string') continue
    const prompt = text.replace(/^\s*<viewer-context\b[^>]*>[\s\S]*?<\/viewer-context>\s*/i, '').trim()
    if (prompt && !/^<pneuma:/i.test(prompt)) return prompt.split('\n')[0]!.slice(0, 240)
  }
}

export type SkillsSession = {
  sessionKey: string
  mode: string
  kind: 'project' | 'quick'
  workspace: string
  stateDir: string
  project?: string
  sessionName?: string
  displayName?: string
  description?: string
  backend?: string
}
export type StagedWork = { key: string; source: string; fingerprint: string; metadata: WorkManifest }
export async function listSkillsSessions(home = homedir(), onProblem?: (message: string) => void): Promise<SkillsSession[]> {
  const raw = await jsonFile(join(home, '.pneuma', 'sessions.json'), 32 * 1024 * 1024)
  const data = record(raw)
  const entries: unknown[] = Array.isArray(raw) ? raw : Array.isArray(data.sessions) ? data.sessions : []
  const projects = new Map<string, string>()
  for (const item of Array.isArray(data.projects) ? data.projects : []) {
    const project = record(item)
    if (typeof project.root === 'string' && isAbsolute(project.root) && !project.root.includes('\0') && resolve(project.root) !== resolve(home) && resolve(project.root) !== dirname(resolve(project.root))) projects.set(project.root, field(project, 'displayName') ?? field(project, 'name') ?? basename(project.root))
  }
  const sessions = new Map<string, SkillsSession>()
  for (const item of entries) {
    const r = record(item)
    const mode = field(r, 'mode') ?? (Array.isArray(raw) ? 'doc' : undefined)
    const id = r.id
    if (!mode || internalModes.has(mode) || typeof id !== 'string' || !id) continue
    const kind = r.kind ?? (Array.isArray(raw) ? 'quick' : undefined)
    if (kind !== 'project' && kind !== 'quick') continue
    const base = kind === 'project' ? r.projectRoot : r.workspace
    if (typeof base !== 'string' || !isAbsolute(base) || base.includes('\0') || resolve(base) === dirname(resolve(base)) || resolve(base) === resolve(home)) continue
    const sid = r.sessionId
    if (kind === 'project' && (typeof sid !== 'string' || !safeName(sid))) continue
    const workspace = kind === 'project' ? join(base, '.pneuma/sessions', String(sid)) : resolve(base)
    const sessionKey = sha256(id)
    sessions.set(sessionKey, {
      sessionKey, mode, kind, workspace, stateDir: kind === 'project' ? workspace : join(workspace, '.pneuma'),
      project: kind === 'project' ? projects.get(base) ?? basename(base) : undefined,
      sessionName: field(r, 'sessionName'), displayName: field(r, 'displayName'),
      description: field(r, 'description'), backend: field(r, 'backendType'),
    })
  }
  // Recent Sessions is capped. The registered project's immediate session directories are
  // also authoritative; use the directory name just as Skills' project launcher does.
  async function olderSessions(root: string, project: string) {
    const base = await canonical(root)
    if (!base) return
    const parent = join(base, '.pneuma/sessions')
    if (await canonical(parent) !== parent) return
    for (const dir of await readdir(parent, { withFileTypes: true })) {
      if (!dir.isDirectory() || !safeName(dir.name)) continue
      const sessionKey = sha256(root + '::' + dir.name)
      if (sessions.has(sessionKey)) continue
      const workspace = join(parent, dir.name)
      try {
        const info = record(await optionalJson(join(workspace, 'session.json'), 512 * 1024))
        const mode = field(info, 'mode')
        if (mode && !internalModes.has(mode) && info.internal !== true && !info.borrow) {
          const registered = join(root, '.pneuma/sessions', dir.name)
          sessions.set(sessionKey, { kind: 'project', project, workspace: registered, stateDir: registered, sessionKey, mode, sessionName: field(info, 'sessionName') })
        }
      } catch (error) { if (!onProblem) throw error; onProblem(String(error)) }
    }
  }
  for (const [root, project] of projects) {
    try { await olderSessions(root, project) }
    catch (error) { if (!onProblem) throw error; onProblem(String(error)) }
  }
  return [...sessions.values()]
}

// Markers from the first-party modes' content-set contracts. Checkpoints below also capture
// outputs outside these layouts and outputs of installed modes that this plugin has never seen.
const marker: Record<string, string> = {
  slide: 'manifest.json', kami: 'manifest.json', webcraft: 'manifest.json', eli5: 'manifest.json', illustrate: 'manifest.json',
  'anime-series': 'bible.json', backlot: 'backlot.json', bansho: 'board.md', brand: 'brand.json', clipcraft: 'project.json',
  cosmos: 'cosmos.json', gridboard: 'board.json', lucid: 'lucid.json', plotwise: 'course.json', remotion: 'src/Root.tsx',
  sprite: 'project.json', sticker: 'pack.json', wordtaste: 'workflow.json', 'mode-maker': 'manifest.ts',
}
// With a root marker, include checkpoint entries from the mode’s declared layout.
const modeDirectories: Record<string, string> = {
  slide: 'slides fonts', eli5: 'pages', illustrate: 'images', webcraft: 'pages css js components', kami: 'pages css js components',
  'anime-series': 'episodes refs', backlot: 'bible shots sound cut', bansho: 'narration illustrations',
  brand: 'marks logos specimens', clipcraft: 'candidates renders', gridboard: 'tiles', lucid: 'rounds scene target-history',
  plotwise: 'nodes', remotion: 'src public out', sprite: 'refs motions items models', sticker: 'stickers character art',
  wordtaste: 'materials taste drafts candidates', 'mode-maker': 'viewer skill seed scripts',
}
const runtime = new Set(('session.json history.json config.json skill-version.json skill-dismissed.json checkpoints.jsonl thumbnail.png viewer-state.json deploy.json resumed-context.xml app-settings.json inbound-handoff.json borrow-result.json collaboration-room.json collaboration-registration.json captures onboard evolution replay-checkout collaboration-imports').split(' '))
const ignore = new Set(('node_modules bower_components venv __pycache__ site-packages shadow.git agents.md claude.md gemini.md pneuma-base.md api-keys.json r2.json cloudflare-pages.json credentials.json secrets.json desktop.ini thumbs.db').split(' '))
function publicPart(name: string) {
  const lower = name.toLowerCase()
  return safeName(name) && !ignore.has(lower) &&
    !/\.(?:pneuma-skills|pem|key|p12|pfx|log|pyc)$/i.test(name)
}
const commonAssets = new Set('assets media images fonts exports export renders output outputs'.split(' '))
const document = new Map([['doc', /\.md$/i], ['draw', /\.excalidraw$/i], ['diagram', /\.drawio$/i]])
const siteBriefNames = new Set(['PRODUCT.md', 'DESIGN.md'])
const rootAsset = /\.(?:html?|css|[cm]?js|jsx|tsx?|md|txt|json|svg|png|jpe?g|gif|webp|avif|webm|mp4|mov|mp3|wav|ogg|pdf|woff2?|ttf|otf|glb|gltf|webmanifest)$/i

async function presentFile(path: string): Promise<boolean> {
  try { return (await lstat(path)).isFile() } catch (error) { if (missing(error)) return false; throw error }
}
async function plainDir(path: string): Promise<boolean> {
  try { return (await lstat(path)).isDirectory() } catch (error) { if (missing(error)) return false; throw error }
}
async function canonical(path: string): Promise<string | undefined> {
  try { return await realpath(path) } catch (error) { if (missing(error)) return undefined; throw error }
}

async function isWorkFile(workspace: string, name: string, flatState: boolean, excluded?: string) {
  const parts = name.split('/')
  if (!parts.every(publicPart) || (flatState && runtime.has(parts[0]!))) return false
  const path = join(workspace, name)
  if ((excluded && within(path, excluded)) || await canonical(path) !== path || !await presentFile(path)) return false
  for (let dir = dirname(path); dir !== workspace; dir = dirname(dir)) {
    if (await plainDir(join(dir, '.pneuma-base'))) return false
  }
  return true
}

// The source is Skills' inventory. ls-files reads the shadow index, and the diff compares two
// recorded trees. Neither command asks Git to discover files in the working directory.
async function checkpointPaths(state: string, signal?: AbortSignal) {
  const dir = join(state, 'shadow.git')
  if (!await plainDir(dir) || !await presentFile(join(dir, 'index'))) return { tracked: new Map<string, string>(), changed: [] }
  const git = async (args: string[]) => (await run('git', ['--no-pager', '--no-replace-objects', '--git-dir=' + dir, ...args], {
    env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' }, signal, timeout: 30_000, maxBuffer: 32 * 1024 * 1024,
  })).stdout
  const tracked = new Map<string, string>()
  for (const line of (await git(['ls-files', '--stage', '-z'])).split('\0')) {
    const match = /^100(?:644|755) ([a-f0-9]{40,64}) 0\t([\s\S]+)$/.exec(line)
    if (match) tracked.set(match[2]!, match[1]!)
  }
  const initial = (await git(['rev-list', '--max-parents=0', 'HEAD'])).trim().split('\n')[0]
  if (!initial || !/^[a-f\d]{40,64}$/.test(initial)) throw new Error('Invalid Skills checkpoint')
  const changed = (await git(['diff', '--no-ext-diff', '--no-textconv', '--no-renames', '--diff-filter=ACMT', '--name-only', '-z', initial, 'HEAD', '--'])).split('\0').filter(Boolean)
  // Skills records newly rendered files above its checkpoint size cap here, outside the Git tree.
  const exclude = join(dir, 'info/exclude')
  if (await canonical(exclude) === exclude && await presentFile(exclude) && (await lstat(exclude)).size < 8 * 1024 * 1024) {
    const file = await open(exclude, constants.O_RDONLY | constants.O_NOFOLLOW)
    try {
      const body = await file.readFile('utf8')
      const block = /^# >>> pneuma:oversized\r?\n([\s\S]*?)^# <<< pneuma:oversized$/m.exec(body)
      for (const path of block?.[1]?.split('\n') ?? []) if (path.startsWith('/')) changed.push(path.slice(1))
    } finally { await file.close() }
  }
  return { tracked, changed }
}

const internalModes = new Set(['evolve', 'project-evolve', 'project-tidy', 'project-onboard'])

function outputReferences(history: unknown, workspace: string, realWorkspace: string): string[] {
  if (!Array.isArray(history)) return []
  const paths = new Set<string>()
  for (const entry of history) {
    const e = record(entry)
    const blocks = e.content ?? record(e.message).content
    if (!Array.isArray(blocks)) continue
    for (const item of blocks) {
      const block = record(item)
      const refs = [block.fileRef, ...(Array.isArray(block.fileRefs) ? block.fileRefs : [])]
      for (const item of refs) {
        const ref = record(item)
        if (!['output', 'write', 'edit'].includes(String(ref.kind)) || typeof ref.path !== 'string') continue
        if (!isAbsolute(ref.path)) paths.add(ref.path)
        else if (within(ref.path, workspace)) paths.add(relative(workspace, ref.path))
        else if (within(ref.path, realWorkspace)) paths.add(relative(realWorkspace, ref.path))
      }
    }
  }
  return [...paths]
}

// Read path-valued fields from the mode's own JSON, such as slides[].file or assets[].uri.
function artifactReferences(data: unknown): string[] {
  const paths: string[] = []
  const pending: unknown[] = [data]
  const fields = /^(?:file|files|path|paths|uri|uris|src|url|image|video|audio|preview|thumbnail|poster|output|outputs|asset|assets|pages|frames|stylesheet|href)$/i
  while (pending.length) {
    const obj = pending.pop()
    if (Array.isArray(obj)) { for (const value of obj) if (value && typeof value === 'object') pending.push(value); continue }
    if (!obj || typeof obj !== 'object') continue
    for (const [key, value] of Object.entries(obj)) {
      if (fields.test(key)) {
        for (const path of Array.isArray(value) ? value : [value]) {
          if (typeof path === 'string' && path.length < 4096 && /\.[a-z\d]{1,12}(?:[?#].*)?$/i.test(path)) paths.push(path)
        }
      }
      if (typeof value === 'object' && value !== null) pending.push(value)
    }
  }
  return paths
}

function relativeReference(from: string, raw: string): string | null {
  let path: string
  try { path = decodeURIComponent(raw.trim().split(/[?#]/, 1)[0] ?? '') } catch { return null }
  if (!path || isAbsolute(path) || /^[a-z][a-z\d+.-]*:/i.test(path)) return null
  const target = posix.normalize(posix.join(posix.dirname(from), path))
  return target.split('/').every(publicPart) ? target : null
}

function historySignature(history: unknown, session: SkillsSession, workspace: string) {
  return sha256(JSON.stringify([firstPrompt(history), sorted(outputReferences(history, session.workspace, workspace))]))
}
export async function sessionHistorySignature(session: SkillsSession) {
  const history = await optionalJson(join(session.stateDir, 'history.json'), 32 * 1024 * 1024)
  return historySignature(history, session, await canonical(session.workspace) ?? session.workspace)
}

export type StageOptions = { excludeRoot?: string; handoffCache?: string; watchDirectories?: { add(path: string, name: string): unknown }; historyRead?(signature: string): void; signal?: AbortSignal }
async function collect(session: SkillsSession, workspace: string, state: string, history: unknown, options: StageOptions) {
  const works = new Map<string, Set<string>>()
  const siteBriefs = new Set<string>()
  let hasOtherRootOutput = false
  const excluded = options.excludeRoot && await canonical(options.excludeRoot)
  if (await plainDir(join(workspace, '.pneuma-base'))) return { works, siteBriefs, hasOtherRootOutput, tracked: new Map<string, string>(), authored: new Set<string>() }
  const watchFile = (file: string) => options.watchDirectories?.add(dirname(file), basename(file))
  const reported = outputReferences(history, session.workspace, workspace)
  const viewer = record(await optionalJson(join(state, 'viewer-state.json'), 256 * 1024))
  const selectedSet = typeof viewer.contentSet === 'string' && safeName(viewer.contentSet) ? viewer.contentSet : ''
  const selectedFile = typeof viewer.file === 'string' && viewer.file.split('/').every(publicPart) ? viewer.file : ''
  const selectedPath = selectedFile && (selectedSet && !selectedFile.startsWith(selectedSet + '/') ? selectedSet + '/' + selectedFile : selectedFile)
  const { changed, tracked } = await checkpointPaths(state, options.signal)
  const outputs = new Set([...reported, ...changed, ...(selectedPath ? [selectedPath] : [])].filter(path => path.split('/').every(publicPart)))
  const paths = new Set([...tracked.keys(), ...outputs].filter(path => path.split('/').every(publicPart)))
  const mark = Object.hasOwn(marker, session.mode) ? marker[session.mode] : undefined
  const isSite = session.mode === 'webcraft' || session.mode === 'kami'
  const siteFolders = new Set(isSite ? [...paths].filter(path => /\.html?$/i.test(path)).map(path => posix.dirname(path)) : [])
  const sets = new Set<string>()
  const candidates = new Set<string>(selectedSet ? [selectedSet] : [])
  for (const path of paths) {
    const parts = path.split('/')
    if (parts.length > 1 && (path === parts[0] + '/' + mark || (isSite && parts.length === 2 && /\.html?$/i.test(path)) || outputs.has(path))) candidates.add(parts[0]!)
  }
  const rootModeDirs = new Set((Object.hasOwn(modeDirectories, session.mode) ? modeDirectories[session.mode]! : '').split(' '))
  const hasRootMarker = mark !== undefined && await isWorkFile(workspace, mark, session.kind === 'project', excluded)
  for (const prefix of candidates) {
    const hasDeclaredMarker = mark !== undefined && await isWorkFile(workspace, prefix + '/' + mark, session.kind === 'project', excluded)
    const hasSitePage = siteFolders.has(prefix)
    if (!hasDeclaredMarker && prefix !== selectedSet && !hasSitePage) continue
    sets.add(prefix)
    if (hasDeclaredMarker) paths.add(prefix + '/' + mark)
  }
  if (hasRootMarker) paths.add(mark!)
  const loose = document.get(session.mode)
  const queue: { path: string; set: string }[] = []
  const requested = new Set<string>()
  const shared = new Set<string>()
  const enqueue = (path: string, set = sets.has(path.split('/')[0]!) ? path.split('/')[0]! : '') => {
    const key = set + '\0' + path
    if (!requested.has(key) && path.split('/').every(publicPart)) { requested.add(key); queue.push({ path, set }) }
  }
  for (const path of paths) {
    const first = path.split('/')[0]!
    if (outputs.has(path) || sets.has(first) || loose?.test(path) || (isSite && !path.includes('/') && (/\.html?$/i.test(path) || siteBriefNames.has(path))) ||
        (hasRootMarker && (path === mark || (path.includes('/') ? rootModeDirs.has(first) || commonAssets.has(first) : rootAsset.test(path))))) enqueue(path)
  }
  for (const prefix of ['', ...sets]) {
    if (session.mode === 'slide' || session.mode === 'bansho') enqueue(posix.join(prefix, 'theme.css'))
  }
  for (let i = 0; i < queue.length; i++) {
    options.signal?.throwIfAborted()
    const { path, set } = queue[i]!
    const absolute = join(workspace, path)
    if (!await isWorkFile(workspace, path, session.kind === 'project', excluded)) {
      if (await canonical(dirname(absolute)) === dirname(absolute) && await plainDir(dirname(absolute)) && !await presentFile(absolute)) watchFile(absolute)
      continue
    }
    watchFile(absolute)
    if (isSite && paths.has(path) && siteBriefNames.has(path)) siteBriefs.add(path)
    const name = set ? posix.relative(set, path) : path
    if (set && name.startsWith('../')) shared.add(path)
    const files = works.get(set) ?? new Set<string>()
    files.add(name)
    works.set(set, files)
    const declaration = name === mark || (set && selectedSet === set && name === 'manifest.json') || name === 'project.json'
    if (declaration && name.endsWith('.json')) {
      if (session.mode === 'sticker' && name === 'pack.json') enqueue(posix.join(set, 'project.json'), set)
      for (const ref of artifactReferences(await optionalJson(absolute, 32 * 1024 * 1024))) {
        const target = relativeReference(path, ref)
        if (target) enqueue(target, set)
      }
    }
    // Explicit relative dependencies retain styling and media even before Skills' next checkpoint.
    if (/\.(?:html?|css)$/i.test(name) && (await lstat(absolute)).size <= 4 * 1024 * 1024) {
      const input = await open(absolute, constants.O_RDONLY | constants.O_NOFOLLOW)
      let text: string
      try { text = await input.readFile('utf8') } finally { await input.close() }
      for (const match of text.matchAll(/(?:\b(?:src|href|poster)=\s*["']([^"']+)["']|url\(\s*["']?([^"')\n]+)["']?\s*\))/gi)) {
        // The native slide player sets its document base to the content set, including for pages in slides/.
        const from = session.mode === 'slide' && /\.html?$/i.test(name) ? posix.join(set, 'index.html') : path
        const target = relativeReference(from, match[1] ?? match[2] ?? '')
        if (target) enqueue(target, set)
      }
    }
  }
  const root = works.get('')
  if (root) for (const path of shared) root.delete(path)
  for (const [set, files] of works) {
    // A saved viewer preference, empty manifest, or theme alone does not constitute a work.
    const needsPages = ['slide', 'webcraft', 'kami', 'eli5', 'illustrate'].includes(session.mode)
    let content = false
    for (const file of files) {
      if (file === 'theme.css' || file === mark && file.endsWith('.json')) continue
      const name = posix.join(set, file)
      if (needsPages && !/\.(?:html?|png|jpe?g|webp|gif|avif|svg|pdf)$/i.test(file) && !outputs.has(name)) continue
      if ((await lstat(join(workspace, name))).size === 0) continue
      content = true
      if (set) break
      if (!siteBriefs.has(file)) { hasOtherRootOutput = true; break }
    }
    if (content) continue
    if (!needsPages && mark && files.has(mark)) {
      const data = record(await optionalJson(join(workspace, set, mark), 32 * 1024 * 1024))
      const meaningful = Object.entries(data).some(([key, value]) => !['title', 'name', 'version', '$schema', 'description', 'settings', 'metadata'].includes(key) &&
        (Array.isArray(value) ? value.length > 0 : value !== null && typeof value === 'object' && Object.keys(value).length > 0))
      if (meaningful) continue
    }
    works.delete(set)
  }
  return { works, siteBriefs, hasOtherRootOutput, tracked, authored: new Set(changed) }
}

async function copyAndHash(input: string, output: string, signal?: AbortSignal, initialBlob?: string) {
  await mkdir(dirname(output), { recursive: true })
  if (await realpath(input) !== input) throw new Error('Skills source moved: ' + basename(input))
  const handle = await open(input, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const before = await handle.stat({ bigint: true })
    if (!before.isFile()) throw new Error('Skills source is no longer a file')
    const hash = createHash('sha256')
    const blob = initialBlob ? createHash(initialBlob.length === 64 ? 'sha256' : 'sha1').update('blob ' + before.size + '\0') : null
    await pipeline(handle.createReadStream({ autoClose: false }), new Transform({
      transform(chunk: Buffer, _encoding, done) { hash.update(chunk); blob?.update(chunk); done(null, chunk) },
    }), createWriteStream(output, { flags: 'wx', mode: 0o600 }), { signal })
    const after = await lstat(input, { bigint: true })
    if (before.ino !== after.ino || before.dev !== after.dev || before.ctimeNs !== after.ctimeNs) throw new Error('Skills source changed: ' + basename(input))
    return { fingerprint: hash.digest('hex') as Fingerprint, changed: blob === null || blob.digest('hex') !== initialBlob }
  } finally { await handle.close() }
}

// Directory items have a storage-wide file limit. Keep a normal, extractable copy of the
// complete work alongside its playable exports when e.g. a Sprite has thousands of frames.
async function archiveLargeWork(source: string, files: string[], hashes: { path: string; fingerprint: Fingerprint }[], work: Pick<WorkManifest, 'mode' | 'contentRoot' | 'entryFile'>, signal?: AbortSignal) {
  const content = join(source, 'content')
  const list = source + '.tar-list'
  const archive = join(source, 'originals.tar')
  await writeFile(list, files.map(path => './' + path + '\0').join(''), { flag: 'wx', mode: 0o600 })
  try {
    // GNU-format archives support long paths. Normalize staging mtimes so an unchanged source
    // produces the same revision across restarts. The product ships on macOS (BSD tar).
    for (const path of files) { signal?.throwIfAborted(); await utimes(join(content, path), 0, 0) }
    await run('/usr/bin/tar', ['--format=' + (process.platform === 'darwin' ? 'gnutar' : 'gnu'), '-cf', archive, '-C', content, '--no-recursion', '--null', '-T', list],
      { signal, env: { ...process.env, COPYFILE_DISABLE: '1', TAR_OPTIONS: '' } })
  } finally { await unlink(list) }
  const digest = createHash('sha256')
  for await (const chunk of createReadStream(archive, { signal })) digest.update(chunk)
  const gallery = await gallerySources(work.mode, files, work.contentRoot, file => optionalJson(join(content, file), 32 * 1024 * 1024))
  const manifests = ['project.json', 'pack.json', 'manifest.json'].map(file => posix.join(work.contentRoot ?? '', file))
  const previews = new Set(gallery.map(item => item.path))
  const posters = new Set(gallery.flatMap(item => item.poster ? [item.poster] : []))
  const priority = (path: string) => {
    if (path === work.entryFile || manifests.includes(path)) return -3
    if (previews.has(path)) return -2
    if (posters.has(path)) return -1
    if (/^(manifest\.json|index\.html?|theme\.css)$|(?:^|\/)preview\.(gif|webp|mp4)$/i.test(path)) return 0
    if (/\.(?:html?|css|[cm]?js|json|pdf|mp4|webm|gif|md)$/i.test(path)) return 1
    if (/(?:^|\/)(?:frames?|cells?)(?:\/|$)/i.test(path)) return 3
    return 2
  }
  // Leave room for originals.tar, work.json and the optional thumbnail.
  const direct = new Set([...files].sort((a, b) => priority(a) - priority(b)).filter(path => priority(path) < 3).slice(0, ITEM_FILES - 3))
  for (const path of files) if (!direct.has(path)) await unlink(join(content, path))
  const retained = hashes.filter(entry => direct.has(entry.path.slice('content/'.length)))
  retained.push({ path: 'originals.tar', fingerprint: digest.digest('hex') as Fingerprint })
  return { hashes: retained, files: sorted(direct), archive: { file: 'originals.tar' as const, files: files.length } }
}

function strings(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const result = value.filter((x): x is string => typeof x === 'string' && !!x.trim()).slice(0, 64).map(x => x.slice(0, 2048))
  return result.length ? result : undefined
}
export async function stageSkillsSession(session: SkillsSession, temporaryRoot: string, options: StageOptions = {}): Promise<StagedWork[]> {
  options.signal?.throwIfAborted()
  const workspace = await canonical(session.workspace)
  if (!workspace) return []
  if (session.kind === 'project') {
    const projectRoot = await canonical(dirname(dirname(dirname(session.workspace))))
    if (!projectRoot || workspace !== join(projectRoot, '.pneuma/sessions', basename(session.workspace))) return []
  }
  const state = session.kind === 'project' ? workspace : join(workspace, '.pneuma')
  const excluded = options.excludeRoot && await canonical(options.excludeRoot)
  if ((excluded && within(workspace, excluded)) || !await plainDir(state)) return []
  for (const name of ['session.json', 'config.json', 'checkpoints.jsonl', 'viewer-state.json', 'history.json', 'thumbnail.png']) options.watchDirectories?.add(state, name)
  const info = record(await jsonFile(join(state, 'session.json'), 512 * 1024))
  // Quick handoff can reuse a workspace for another mode while both entries remain in Recent Sessions.
  if (info.mode !== session.mode || internalModes.has(session.mode) || info.internal === true || record(info.borrow).role === 'borrow-target') return []
  const birth = typeof info.createdAt === 'number' && Number.isSafeInteger(info.createdAt) && info.createdAt > 0 && Number.isFinite(new Date(info.createdAt).getTime()) ? info.createdAt : null
  // Skills consumes the inbound brief after the first turn. Keep only the fields shown with
  // the work, keyed by this exact session generation, including when its first output is still pending.
  const handoffPath = join(workspace, '.pneuma/inbound-handoff.json')
  if (await plainDir(dirname(handoffPath))) options.watchDirectories?.add(dirname(handoffPath), basename(handoffPath))
  const current = await canonical(handoffPath) === handoffPath ? record(await optionalJson(handoffPath, 512 * 1024)) : {}
  const cache = options.handoffCache && birth ? join(options.handoffCache, sha256(session.sessionKey + '.' + birth) + '.json') : undefined
  let h = current
  if (cache && current.target_mode === session.mode) {
    const brief = Object.fromEntries(['target_mode', 'source_mode', 'source_session_id', 'intent', 'summary'].map(key => [key, field(current, key)]))
    const encoded = JSON.stringify({ ...brief, suggested_files: strings(current.suggested_files), key_decisions: strings(current.key_decisions) })
    const previous = await jsonFile(cache, 512 * 1024)
    if (JSON.stringify(previous) !== encoded) {
      await mkdir(dirname(cache), { recursive: true, mode: 0o700 })
      const temporary = cache + '.' + randomUUID() + '.tmp'
      try {
        await writeFile(temporary, encoded, { flag: 'wx', mode: 0o600 })
        await rename(temporary, cache)
      } finally { await unlink(temporary).catch(error => { if (!missing(error)) throw error }) }
    }
  } else if (cache && !current.target_mode) {
    h = record(await jsonFile(cache, 512 * 1024))
  }
  const handoff = h.target_mode === session.mode ? {
    intent: field(h, 'intent'), summary: field(h, 'summary'), sourceMode: field(h, 'source_mode'),
    suggestedFiles: strings(h.suggested_files), keyDecisions: strings(h.key_decisions),
  } : undefined
  const history = await optionalJson(join(state, 'history.json'), 32 * 1024 * 1024)
  options.historyRead?.(historySignature(history, session, workspace))
  const { works: groups, siteBriefs, hasOtherRootOutput, tracked, authored } = await collect(session, workspace, state, history, options)
  if (!groups.size) return []
  const description = field(info, 'description') ?? session.description ?? firstPrompt(history)
  const title = field(info, 'sessionName') ?? session.sessionName ?? field(info, 'displayName') ?? session.displayName ?? session.mode
  const cfg = session.mode === 'slide' ? record(await optionalJson(join(state, 'config.json'), 512 * 1024)) : {}
  const dimension = (v: unknown) => (typeof v === 'number' || typeof v === 'string') && Number.isSafeInteger(Number(v)) && Number(v) > 0 && Number(v) <= 16384 ? Number(v) : undefined
  // A document or drawing is independently openable. Keep its relative paths so the original
  // Markdown can still resolve images; store loose additional outputs together as a session item.
  const independent = new Set<string>()
  const rootFiles = groups.get('')
  const pattern = document.get(session.mode)
  if (pattern && rootFiles) {
    const used = new Set<string>()
    for (const path of sorted(rootFiles).filter(name => pattern.test(name))) {
      if ((await lstat(join(workspace, path))).size === 0) { used.add(path); continue }
      const files = new Set([path])
      if (session.mode === 'doc') {
        const handle = await open(join(workspace, path), constants.O_RDONLY | constants.O_NOFOLLOW)
        try {
          if ((await handle.stat()).size <= 8 * 1024 * 1024) {
            const md = await handle.readFile('utf8')
            for (const match of md.matchAll(/(?:!?\[[^\]\n]*\]\(|(?:src|href)=["'])(?:<([^>]+)>|([^\s)"'>]+))/g)) {
              const raw = (match[1] ?? match[2] ?? '').split(/[?#]/, 1)[0]
              if (!raw || isAbsolute(raw) || /^[a-z][a-z\d+.-]*:/i.test(raw)) continue
              let decoded: string
              try { decoded = decodeURIComponent(raw) } catch { continue }
              const target = posix.normalize(posix.join(posix.dirname(path), decoded))
              if (!isAbsolute(decoded) && await isWorkFile(workspace, target, session.kind === 'project', excluded)) {
                files.add(target)
                options.watchDirectories?.add(dirname(join(workspace, target)), basename(target))
              }
            }
          }
        } finally { await handle.close() }
      } else {
        for (const ext of ['.svg', '.png', '.pdf']) {
          for (const exportPath of [path + ext, path.slice(0, -extname(path).length) + ext]) {
            options.watchDirectories?.add(dirname(join(workspace, exportPath)), basename(exportPath))
            if (await isWorkFile(workspace, exportPath, session.kind === 'project', excluded)) files.add(exportPath)
          }
        }
      }
      independent.add(path)
      groups.set(path, files)
      for (const file of files) used.add(file)
    }
    for (const file of used) rootFiles.delete(file)
    if (!rootFiles.size) groups.delete('')
  }
  const thumbnail = await presentFile(join(state, 'thumbnail.png'))
  const pending: Array<{
    key: string; source: string; set: string; prefix: string; contentRoot?: string; entryFile?: string
    files: string[]; hashes: { path: string; fingerprint: Fingerprint }[]
  }> = []
  const sets = sorted(groups.keys())
  if (siteBriefs.size && sets[0] === '') { sets.shift(); sets.push('') }
  let briefAttached = false
  for (const set of sets) {
    options.signal?.throwIfAborted()
    const originals = groups.get(set)!
    const hasPages = siteBriefs.size > 0 && [...originals].some(path => !path.startsWith('../') && /\.html?$/i.test(path))
    // Process the root last. A project brief stands alone until a real site has been collected.
    if (!set && briefAttached && !hasPages) {
      if (!hasOtherRootOutput) continue
      for (const brief of siteBriefs) originals.delete(brief)
    }
    const attachBriefs = !!set && hasPages
    if (attachBriefs) for (const brief of siteBriefs) originals.add(posix.relative(set, brief))
    const entryFile = independent.has(set) ? set : undefined
    const prefix = entryFile ? '' : set
    // Cross-set dependencies keep their original relative URLs, including ../_shared/.
    const fullLayout = !!prefix && [...originals].some(file => file.startsWith('../'))
    const contentRoot = fullLayout ? prefix : undefined
    const sourcePrefix = fullLayout ? '' : prefix
    const key = sha256(JSON.stringify([session.sessionKey, birth, set]))
    const source = join(temporaryRoot, key)
    const files = sorted([...originals].map(file => fullLayout ? posix.join(prefix, file) : file))
    const hashes: { path: string; fingerprint: Fingerprint }[] = []
    // An untouched seed is the initial checkpoint. A human may edit a known file before
    // the next agent turn, so compare its bytes to the recorded blob as they are copied.
    // A changed brief can accompany an authored site, but cannot turn an untouched site seed into one.
    const companionBriefs = attachBriefs || (!set && briefAttached)
    const countsAsWork = (path: string) => !companionBriefs || !siteBriefs.has(path)
    let hasWork = !tracked.size || files.some(path => countsAsWork(path) && authored.has(posix.join(sourcePrefix, path)))
    for (const path of files) {
      const target = 'content/' + path
      const name = posix.join(sourcePrefix, path)
      const copied = await copyAndHash(join(workspace, name), join(source, target), options.signal, hasWork ? undefined : tracked.get(name))
      hasWork ||= countsAsWork(path) && copied.changed
      hashes.push({ path: target, fingerprint: copied.fingerprint })
    }
    if (!hasWork) continue
    briefAttached ||= attachBriefs
    pending.push({ key, source, set, prefix, contentRoot, entryFile, files, hashes })
  }
  // A session cover identifies its work when exactly one actual item survived seed and brief filtering.
  const cover = thumbnail && pending.length === 1
  const backend = field(info, 'backendType') ?? session.backend
  const thread = field(info, 'agentSessionId')
  const codexThreadId = backend === 'codex' && thread && validOpenId(thread, 'uuid') ? thread : undefined
  const works: StagedWork[] = []
  for (const work of pending) {
    options.signal?.throwIfAborted()
    const { key, source, set, prefix, contentRoot, entryFile } = work
    let { files, hashes } = work
    let archive: WorkManifest['archive']
    if (files.length + 1 + Number(cover) > ITEM_FILES) {
      const packed = await archiveLargeWork(source, files, hashes, { mode: session.mode, contentRoot, entryFile }, options.signal)
      files = packed.files
      hashes = packed.hashes
      archive = packed.archive
    }
    const nativeManifest = Object.hasOwn(marker, session.mode) ? marker[session.mode] : undefined
    const candidates = ['manifest.json']
    if (nativeManifest?.endsWith('.json') && nativeManifest !== 'manifest.json') candidates.push(nativeManifest)
    let workTitle: string | undefined
    for (const name of candidates) {
      const file = posix.join(contentRoot ?? '', name)
      if (files.includes(file)) workTitle = field(record(await optionalJson(join(source, 'content', file), 32 * 1024 * 1024)), 'title')
      if (workTitle) break
    }
    const metadata: WorkManifest = {
      version: 1, sessionKey: session.sessionKey, mode: session.mode, title: workTitle ?? (entryFile ? basename(entryFile, extname(entryFile)) : set || title),
      sessionTitle: title, entryFile, contentRoot, contentSet: prefix || undefined, project: session.project, backend, codexThreadId,
      description, sourceSessionId: field(info, 'sourceSessionId') ?? (handoff && field(h, 'source_session_id')),
      createdAt: birth === null ? undefined : new Date(birth).toISOString(),
      handoff, files, archive, slideWidth: dimension(cfg.slideWidth), slideHeight: dimension(cfg.slideHeight),
      thumbnail: cover ? 'thumbnail.png' : undefined,
    }
    if (metadata.thumbnail) hashes.push({ path: 'thumbnail.png', fingerprint: (await copyAndHash(join(state, 'thumbnail.png'), join(source, 'thumbnail.png'), options.signal)).fingerprint })
    const data = JSON.stringify(metadata, null, 2) + '\n'
    await writeFile(join(source, 'work.json'), data, { flag: 'wx', mode: 0o600 })
    hashes.push({ path: 'work.json', fingerprint: sha256(data) as Fingerprint })
    works.push({ key, source, metadata, fingerprint: fingerprintOfManifest(hashes) })
  }
  return works
}
