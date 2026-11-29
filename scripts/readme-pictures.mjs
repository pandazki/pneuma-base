// Takes the README's pictures of the Mac app, light and dark: the Chinese README's into docs/assets/,
// the English README's into docs/assets/en/. Build the app first (app/build.sh), then:
//   node scripts/readme-pictures.mjs [--lang zh|en] [--keep] [--library-only]
// It builds a demonstration library from nothing: an independent developer's working library for a
// small product (Mossnote), with Claude Code, Codex, Cursor and an agent named voice-notes at work over
// the last week. Everything in it is made up: the text files its things start from are in
// scripts/readme-pictures/, the pictures and the PDF are drawn here, hosts are space.example.com, and
// the library sits in a temporary HOME that the pages show as ~. Each command runs with the clock moved
// to its moment in the story, so the feed has days. Then it starts the built app through its verify
// script's picture mode, on that library with that HOME, while a local stand-in for PneumaSpace answers.
// --lang tells the story in Chinese (zh, the default) or English (en): the names of its files and what
// is said in it come from TOLD_IN, each text file comes from scripts/readme-pictures/<lang>/ where that
// folder has a copy of it, and the app and every command speak that language. --keep leaves the
// temporary folder, with the library and the pictures as captured; --library-only builds the library,
// says where, and stops.
/* global Buffer */
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { crc32, deflateSync, inflateSync } from 'node:zlib'

const repo = fileURLToPath(new URL('..', import.meta.url))
const texts = join(repo, 'scripts/readme-pictures')
const app = join(repo, 'app/dist/Pneuma Base.app')
const node = join(app, 'Contents/MacOS/node')
const bin = join(app, 'Contents/Resources/cli/dist/bin.js')
const keep = process.argv.includes('--keep')
const langAt = process.argv.indexOf('--lang')
const lang = langAt === -1 ? 'zh' : process.argv[langAt + 1]
const assets = join(repo, 'docs/assets', lang === 'zh' ? '' : lang)

/** The story as told in each language, in the order it happens: the library paths of the files named in it, and what the agents and the owner say. */
const TOLD_IN = {
  zh: {
    pricingNotes: 'research/定价备忘.md',
    pricingTask: '比较 Stripe 与 Paddle 的定价',
    pricingBasis: '所有者在对话中说明：付费用户约 60% 在欧洲',
    pricingNote: '按 11 月的公开价目计算，不含大客户折扣',
    decision: '选用 Paddle：代缴欧洲的税',
    landingTask: 'Landing page 第二版',
    smallStudio: 'interviews/访谈-小型工作室.md',
    interviewsTask: '整理 11 月的用户访谈',
    interviewNotes: 'interviews/访谈纪要.md',
    interviewsNote: '受访者都想要按年付费',
    docsTask: '给 docs 站点加搜索',
    docsBasis: '所有者要求：中文和英文都能搜到',
    docsNote: '加上搜索，中英文都可以',
    voiceTask: '转写新的访谈录音',
    transcripts: '转写',
    indieDesigner: 'interviews/访谈-独立设计师.md',
    recording: '访谈录音（独立设计师）.m4a',
    revisedNote: '加入独立设计师的访谈',
    ask: '访谈录音体积大，需要同步到对象存储备份',
    edit: '- 年付改为 $76 之后，定价页一起改。\n',
    pairing: '为 docs 站点写搜索的提示文字，需要读取 sites/docs/',
  },
  en: {
    pricingNotes: 'research/pricing-notes.md',
    pricingTask: 'Compare Stripe and Paddle pricing',
    pricingBasis: 'The owner said in the conversation: about 60% of paying users are in Europe',
    pricingNote: "Calculated from November's public rates, without volume discounts",
    decision: 'Use Paddle: it collects and remits EU tax',
    landingTask: 'Landing page v2',
    smallStudio: 'interviews/interview-small-studio.md',
    interviewsTask: "Write up November's user interviews",
    interviewNotes: 'interviews/interview-notes.md',
    interviewsNote: 'Every interviewee wants to pay yearly',
    docsTask: 'Add search to the docs site',
    docsBasis: 'The owner asked that search find a page by its synonyms too',
    docsNote: 'Added search that matches synonyms',
    voiceTask: 'Transcribe the new interview recording',
    transcripts: 'transcripts',
    indieDesigner: 'interviews/interview-indie-designer.md',
    recording: 'Interview recording (indie designer).m4a',
    revisedNote: "Added the indie designer's interview",
    ask: 'The interview recordings are large and need a backup in object storage',
    edit: '- When the yearly price changes to $76, change the pricing page too.\n',
    pairing: 'Writing the search hints for the docs site; needs to read sites/docs/',
  },
}
if (!Object.hasOwn(TOLD_IN, lang)) throw new Error(`No story in ${lang}: --lang takes ${Object.keys(TOLD_IN).join(' or ')}.`)
const told = TOLD_IN[lang]

if (!existsSync(node)) throw new Error(`No app at ${app}: build it with app/build.sh first.`)
const work = realpathSync(mkdtempSync(join(tmpdir(), 'pneuma-pictures-')))
const home = join(work, 'home')
const pbHome = join(home, '.pneuma-base')
const library = join(home, 'Studio')
const raw = join(work, 'pictures')
const clock = join(work, 'clock.mjs')
mkdirSync(pbHome, { recursive: true })
for (const folder of ['.claude', '.codex', '.cursor', 'Downloads', 'code/mossnote', 'code/mossnote-site']) mkdirSync(join(home, folder), { recursive: true })

// The moment a command runs at: PICTURES_AT moves the process's clock there.
writeFileSync(
  clock,
  `const at = process.env.PICTURES_AT
if (at) {
  const shift = Date.parse(at) - Date.now()
  const Real = Date
  globalThis.Date = class extends Real {
    constructor(...args) { super(...(args.length === 0 ? [Real.now() + shift] : args)) }
    static now() { return Real.now() + shift }
  }
}
`,
)

// ---- moments: days before today at a time of day, or minutes before now ----

const now = new Date()
const day = (n, hm) => {
  const d = new Date(now)
  d.setDate(d.getDate() + n)
  const [h, m] = hm.split(':').map(Number)
  d.setHours(h, m, 0, 0)
  return d
}
const ago = (minutes) => new Date(now.getTime() - minutes * 60_000)

// ---- pictures and a PDF, drawn ----

const clamp = (v) => Math.max(0, Math.min(1, v))
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16))
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t)
/** How much of the pixel at x, y a disc covers. */
const disc = (x, y, cx, cy, r) => clamp(r - Math.hypot(x + 0.5 - cx, y + 0.5 - cy) + 0.5)
/** How much of the pixel at x, y a rounded rectangle covers. */
const box = (x, y, left, top, w, h, r) => {
  const dx = Math.max(Math.abs(x + 0.5 - (left + w / 2)) - (w / 2 - r), 0)
  const dy = Math.max(Math.abs(y + 0.5 - (top + h / 2)) - (h / 2 - r), 0)
  return clamp(r - Math.hypot(dx, dy) + 0.5)
}

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
/** A PNG chunk: length, type, data, and the CRC of type and data. */
function chunk(type, data) {
  const head = Buffer.alloc(4)
  head.writeUInt32BE(data.length)
  const sum = Buffer.alloc(4)
  sum.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type), data])))
  return Buffer.concat([head, Buffer.from(type), data, sum])
}

/** A PNG of width × height whose pixel at x, y is paint(x, y): [r, g, b] or [r, g, b, a], 0 to 255. */
function png(width, height, paint) {
  const row = width * 4 + 1
  const pixels = Buffer.alloc(row * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b, a = 255] = paint(x, y)
      pixels.set([r, g, b, a].map(Math.round), y * row + 1 + x * 4)
    }
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([8, 6, 0, 0, 0], 8)
  return Buffer.concat([PNG_SIGNATURE, chunk('IHDR', header), chunk('IDAT', deflateSync(pixels, { level: 9 })), chunk('IEND', Buffer.alloc(0))])
}

/** The mark's three stones of moss: centre and radius on a 512-pixel square. */
const STONES = [[196, 300, 92], [318, 214, 64], [344, 336, 40]]
const stones = (x, y) => Math.max(...STONES.map(([cx, cy, r]) => disc(x, y, cx, cy, r)))
const logo = png(512, 512, (x, y) => [...mix(mix(hex('#7cc093'), hex('#2f6b4c'), (x + y) / 1024), [255, 255, 255], stones(x, y) * 0.94), box(x, y, 16, 16, 480, 480, 116) * 255])
const mono = png(512, 512, (x, y) => mix(hex('#ffffff'), hex('#1d2b24'), stones(x, y)))

const hills = (x, base, amp, f, phase) => base + amp * Math.sin(x * f + phase) + amp * 0.4 * Math.sin(x * f * 2.3 + phase * 1.7)
const hero = png(1600, 900, (x, y) => {
  let c = mix(hex('#f4e6cf'), hex('#e3eee4'), y / 900)
  c = mix(c, hex('#f0b46a'), disc(x, y, 1170, 300, 112))
  for (const [base, amp, f, phase, color] of [[560, 46, 0.004, 0.5, '#a9cdb0'], [650, 58, 0.0031, 2.1, '#74a984'], [760, 40, 0.0052, 4.0, '#3f7d5a']]) c = mix(c, hex(color), clamp(y + 0.5 - hills(x, base, amp, f, phase)))
  return c
})

const SWATCHES = ['#3f7d5a', '#6fae7f', '#d98e5f', '#1d2b24', '#e9e4d6']
const palette = png(1200, 640, (x, y) => {
  let c = hex('#f6f4ee')
  SWATCHES.forEach((s, i) => {
    c = mix(c, hex('#d6d1c4'), box(x, y, 78 + i * 214, 158, 188, 324, 30))
    c = mix(c, hex(s), box(x, y, 80 + i * 214, 160, 184, 320, 28))
  })
  return c
})

const cover = png(1200, 630, (x, y) => {
  let c = mix(hex('#4f9a6b'), hex('#1f4d36'), (x / 1200) * 0.6 + (y / 630) * 0.4)
  for (const [cx, cy, r, a] of [[930, 260, 230, 0.12], [1040, 470, 140, 0.1], [260, 520, 90, 0.08]]) c = mix(c, [255, 255, 255], disc(x, y, cx, cy, r) * a)
  for (const [cx, cy, r] of [[150, 170, 46], [212, 128, 32], [226, 190, 20]]) c = mix(c, [255, 255, 255], disc(x, y, cx, cy, r))
  return c
})

const avatar = png(400, 400, (x, y) => {
  let c = mix(hex('#74b88a'), hex('#2f6b4c'), (x + y) / 800)
  for (const [cx, cy, r] of [[160, 230, 70], [252, 166, 48], [270, 258, 30]]) c = mix(c, [255, 255, 255], disc(x, y, cx, cy, r))
  return [...c, disc(x, y, 200, 200, 196) * 255]
})

const pattern = png(900, 900, (x, y) => {
  const [cx, cy] = [Math.floor(x / 90) * 90 + 45, Math.floor(y / 90) * 90 + 45]
  const r = 12 + ((cx * 7 + cy * 13) % 5) * 6
  return mix(hex('#f6f4ee'), hex((cx + cy) % 180 === 0 ? '#6fae7f' : '#3f7d5a'), disc(x, y, cx, cy, r))
})

const banner = png(1500, 500, (x, y) => {
  let c = mix(hex('#2b4a3c'), hex('#d98e5f'), clamp(y / 500 - 0.1))
  c = mix(c, hex('#f6d7a7'), disc(x, y, 380, 330, 70))
  for (const [base, amp, f, phase, color] of [[330, 30, 0.006, 1.0, '#4f7f63'], [400, 36, 0.004, 3.2, '#2f5a45'], [450, 20, 0.008, 5.1, '#1d2b24']]) c = mix(c, hex(color), clamp(y + 0.5 - hills(x, base, amp, f, phase)))
  return c
})

/** A screen of the product, as exported for the landing page: a sidebar and lines of a page. */
const screen = (accent, lines) =>
  png(1280, 800, (x, y) => {
    let c = x < 260 ? hex('#efece3') : hex('#fbfaf6')
    for (let i = 0; i < 6; i++) c = mix(c, hex(i === 1 ? accent : '#d9d4c6'), box(x, y, 32, 96 + i * 44, i === 1 ? 196 : 150 - i * 9, 22, 8))
    c = mix(c, hex('#1d2b24'), box(x, y, 320, 90, 420, 34, 8))
    lines.forEach((w, i) => (c = mix(c, hex('#cfcabd'), box(x, y, 320, 170 + i * 40, w, 16, 8))))
    c = mix(c, hex(accent), box(x, y, 320, 170 + lines.length * 40 + 30, 560, 240, 18) * 0.85)
    return c
  })

/** A PDF of pages, each a content stream; fonts F1 Helvetica and F2 Helvetica-Bold, ASCII text only. */
function pdf(width, height, pages) {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>']
  const kids = []
  for (const stream of pages) {
    objects.push(`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`)
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${objects.length} 0 R >>`)
    kids.push(`${objects.length} 0 R`)
  }
  objects[1] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${kids.length} >>`
  let out = '%PDF-1.4\n'
  const offsets = objects.map((body, i) => {
    const at = Buffer.byteLength(out)
    out += `${i + 1} 0 obj\n${body}\nendobj\n`
    return at
  })
  const xref = Buffer.byteLength(out)
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(out)
}
const rgb = (h) => hex(h).map((v) => (v / 255).toFixed(3)).join(' ')
const circle = (cx, cy, r) => {
  const k = r * 0.5523
  return `${cx + r} ${cy} m ${cx + r} ${cy + k} ${cx + k} ${cy + r} ${cx} ${cy + r} c ${cx - k} ${cy + r} ${cx - r} ${cy + k} ${cx - r} ${cy} c ${cx - r} ${cy - k} ${cx - k} ${cy - r} ${cx} ${cy - r} c ${cx + k} ${cy - r} ${cx + r} ${cy - k} ${cx + r} ${cy} c f`
}
const text = (font, size, x, y, words) => `BT /${font} ${size} Tf ${x} ${y} Td (${words}) Tj ET`
const guidelines = pdf(842, 595, [
  [`${rgb('#3f7d5a')} rg 0 0 842 595 re f`, '1 1 1 rg', circle(118, 452, 46), circle(180, 494, 32), circle(194, 432, 20), text('F2', 54, 64, 250, 'Brand Guidelines'), text('F1', 22, 66, 210, 'Mossnote  /  2026'), `${rgb('#cfe5d6')} rg`, text('F1', 13, 66, 64, 'Logo, colour, type and voice for the product and its sites.')].join('\n'),
  [
    `${rgb('#f6f4ee')} rg 0 0 842 595 re f`,
    `${rgb('#1d2b24')} rg`,
    text('F2', 30, 64, 500, 'Colour'),
    ...SWATCHES.map((s, i) => `${rgb(s)} rg ${64 + i * 146} 250 126 190 re f ${rgb('#1d2b24')} rg ${text('F1', 13, 64 + i * 146, 226, s.toUpperCase())}`),
    text('F1', 14, 64, 120, 'Moss is the primary colour. Clay is for calls to action only.'),
  ].join('\n'),
])

// ---- the files the story puts, outside the library where their owner keeps them ----

/**
 * Copies scripts/readme-pictures/<from> (a file or folder) into `into`, under the name of <to> or its
 * own, with the story's language's copy from scripts/readme-pictures/<lang>/<from> over it, file by
 * file; either may be missing, not both. Returns where it went.
 */
function stage(from, into, to = basename(from)) {
  const at = join(into, to)
  const sources = [join(texts, from), join(texts, lang, from)].filter((source) => existsSync(source))
  if (sources.length === 0) throw new Error(`No ${from} in ${texts} or ${join(texts, lang)}`)
  mkdirSync(dirname(at), { recursive: true })
  for (const source of sources) cpSync(source, at, { recursive: true })
  return at
}
/** Writes bytes as a file at `into`/`name`; returns where it went. */
function drop(into, name, bytes) {
  const at = join(into, name)
  mkdirSync(dirname(at), { recursive: true })
  writeFileSync(at, bytes)
  return at
}
const downloads = join(home, 'Downloads')
const code = join(home, 'code/mossnote')
const site = join(home, 'code/mossnote-site')

// ---- a stand-in for PneumaSpace on Cloudflare, whose shown host is space.example.com ----

/**
 * The control API calls the deploy plugin makes, answered from memory; sites are at
 * https://space.example.com/apps/<name>/. While `refuse` is set, uploads are refused as PneumaSpace
 * refuses too many at once, and `refused` turns true at the first one refused.
 */
function standIn() {
  const apps = new Map()
  const tickets = new Map()
  const space = { refuse: false, refused: false, port: 0, close: () => server.close() }
  const requests = { 'studio-sites-landing-v2': 1284, 'studio-sites-docs': 412, 'studio-sites-blog': 97 }
  const summary = (a) => ({ id: a.id, name: a.name, url: `https://space.example.com/apps/${a.name}/`, status: a.status, ownerId: 'u-studio', manager: a.manager, observedAt: Date.now() })
  const detail = (a) => ({ ...summary(a), current: a.releases.find((r) => r.number === a.current) ?? null, releases: a.releases, usage: { requests: requests[a.name] ?? 0, errors: 0 }, lastAccessAt: Date.now() - 600_000 })
  const server = createServer((req, res) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      const body = Buffer.concat(chunks)
      const json = () => JSON.parse(body.toString() || '{}')
      const send = (status, data, headers = {}) => {
        res.writeHead(status, { 'content-type': 'application/json', ...headers })
        res.end(JSON.stringify(data))
      }
      const path = new URL(req.url, 'http://stand-in').pathname
      const route = `${req.method} ${path.replace(/\/apps\/[^/]+/, '/apps/:id').replace(/\/upload\/[^/]+/, '/upload/:id')}`
      const app = apps.get(path.split('/')[4])
      switch (route) {
        case 'POST /api/v1/auth/login':
          return send(200, { csrf: 'csrf', user: { id: 'u-studio' }, tenants: [{ id: 't-studio' }] }, { 'set-cookie': 'session=stand-in; Path=/' })
        case 'POST /api/v1/auth/logout':
          return send(200, {})
        case 'GET /api/v1/tenants/t-studio/apps':
          return send(200, { items: [...apps.values()].map(summary) })
        case 'POST /api/v1/tenants/t-studio/apps': {
          const { name, manager } = json()
          const made = { id: `a-${apps.size + 1}`, name, manager, status: 'registered', releases: [], current: null, uploads: 0 }
          apps.set(made.id, made)
          return send(200, summary(made))
        }
        case 'GET /api/v1/apps/:id':
          return send(200, detail(app))
        case 'POST /api/v1/apps/:id/actions': {
          const action = json()
          if (action.type === 'remove') app.status = 'removed'
          if (action.type === 'resume') app.status = 'registered'
          if (action.type === 'rollback') app.current = action.release
          return send(200, detail(app))
        }
        case 'POST /api/v1/apps/:id/uploads': {
          if (space.refuse) {
            space.refused = true
            return send(429, { error: { code: 'upload_limit', message: 'too many pending uploads' } })
          }
          const uploadId = `u-${tickets.size + 1}`
          tickets.set(uploadId, { app, digest: json().digest })
          return send(200, { url: `http://127.0.0.1:${space.port}/upload/${uploadId}`, uploadId, headers: {} })
        }
        case 'PUT /upload/:id':
          return send(200, {})
        case 'POST /api/v1/apps/:id/releases': {
          const ticket = tickets.get(json().uploadId)
          const number = app.releases.length + 1
          app.releases.unshift({ number, digest: ticket.digest, createdAt: Date.now() })
          app.current = number
          app.uploads++
          return send(200, {})
        }
        case 'GET /api/v1/apps/:id/state':
          return send(200, { artifacts: { uploads: app.uploads, maxUploads: 200, reservedBytes: app.uploads * 3 * 40_000, limitBytes: 3 * 10 * 1024 * 1024 } })
        default:
          return send(501, { error: { code: 'stand_in', message: `the stand-in does not answer ${req.method} ${path}` } })
      }
    })
  })
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(Object.assign(space, { port: server.address().port }))))
}

// ---- the command line, as the owner or as an agent by its grant, at a moment ----

/** A scene: a session of one agent, in its working directory. */
const scene = (cwd) => ({ id: randomUUID(), cwd })

/** Runs a command and resolves with what it printed; `as` an agent runs it by the agent's grant, in its scene's directory and session. */
function cli(args, { as = null, at = null, in: sc = null } = {}) {
  const env = { HOME: home, PATH: '/usr/bin:/bin', PNEUMA_BASE_HOME: pbHome, PNEUMA_BASE_LANG: lang }
  if (at) env.PICTURES_AT = at.toISOString()
  if (sc) env.PNEUMA_BASE_SESSION = sc.id
  const argv = ['--import', pathToFileURL(clock).href, bin, ...(as ? [`@${as}`] : ['--library', library]), ...args]
  return new Promise((resolve, reject) => {
    const child = spawn(node, argv, { cwd: sc?.cwd ?? home, env, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    child.stdout.on('data', (d) => (out += d))
    child.stderr.on('data', (d) => (out += d))
    child.on('close', (status) => (status === 0 ? resolve(out) : reject(new Error(`pneuma-base ${args.join(' ')} (${status}):\n${out}`))))
  })
}

// ---- the story ----

const space = await standIn()
const owner = join(home, '.pneuma-space/hosts/space.example.com/owner.json')
mkdirSync(dirname(owner), { recursive: true })
writeFileSync(owner, JSON.stringify({ origin: `http://127.0.0.1:${space.port}`, account: 'studio', key: 'stand-in' }))

const pricing = scene(code)
const landing = scene(site)
const interviews = scene(code)
const docs = scene(code)
const voice = scene(home)
const imported = (from, to, at) => ({ at, args: ['put', from, '--to', to, '--imported', '--by', 'owner'] })

/** Each act: when, who, and the command; `write` instead adds a line to a file of the library directly, as an editor does. */
const story = [
  { at: day(-7, '09:00'), args: ['plugin', 'enable', 'version'] },
  { at: day(-7, '09:00'), args: ['plugin', 'enable', 'search'] },
  { at: day(-7, '09:01'), args: ['plugin', 'enable', 'deploy'] },
  { at: day(-7, '09:03'), args: ['agent', 'connect', 'claude-code'] },
  { at: day(-7, '09:04'), args: ['agent', 'connect', 'codex'] },
  { at: day(-7, '09:05'), args: ['agent', 'connect', 'cursor'] },
  imported(stage('sites/docs', downloads), 'sites/docs', day(-6, '09:12')),
  imported(stage('sites/blog', downloads), 'sites/blog', day(-6, '09:13')),
  imported(stage('research/stripe-pricing.html', downloads), 'research/stripe-pricing.html', day(-6, '09:20')),
  imported(stage('research/paddle-pricing.html', downloads), 'research/paddle-pricing.html', day(-6, '09:21')),
  imported(stage(told.pricingNotes, downloads), told.pricingNotes, day(-6, '09:24')),
  { at: day(-6, '09:40'), as: 'claude-code', in: pricing, args: ['start', told.pricingTask] },
  { at: day(-6, '10:25'), as: 'claude-code', in: pricing, args: ['put', stage('research/pricing-comparison.md', code), '--to', 'research/pricing-comparison.md', '--generated', '--from', 'research/stripe-pricing.html', 'research/paddle-pricing.html', '--from-external', told.pricingBasis] },
  { at: day(-6, '10:27'), as: 'claude-code', in: pricing, args: ['say', 'note', 'research/pricing-comparison.md', told.pricingNote] },
  imported(drop(downloads, 'Brand Guidelines.pdf', guidelines), 'brand/Brand Guidelines.pdf', day(-5, '09:50')),
  imported(drop(downloads, 'logo.png', logo), 'brand/logo.png', day(-5, '09:51')),
  imported(drop(downloads, 'hero.png', hero), 'brand/hero.png', day(-5, '09:51')),
  imported(drop(downloads, 'palette.png', palette), 'brand/palette.png', day(-5, '09:52')),
  imported(drop(downloads, 'logo-mono.png', mono), 'brand/logo-mono.png', day(-5, '09:52')),
  imported(drop(downloads, 'pattern.png', pattern), 'brand/pattern.png', day(-5, '09:52')),
  imported(drop(downloads, 'banner.png', banner), 'brand/banner.png', day(-5, '09:52')),
  imported(drop(downloads, 'mockup-notebook.png', screen('#6fae7f', [520, 460, 500, 380])), 'brand/mockup-notebook.png', day(-5, '09:52')),
  imported(drop(downloads, 'social/og-cover.png', cover), 'brand/social/og-cover.png', day(-5, '09:52')),
  imported(drop(downloads, 'social/avatar.png', avatar), 'brand/social/avatar.png', day(-5, '09:53')),
  { at: day(-5, '10:02'), args: ['say', 'decision', 'research/pricing-comparison.md', told.decision] },
  { at: day(-5, '14:10'), as: 'cursor', in: landing, args: ['start', told.landingTask] },
  { at: day(-5, '15:34'), as: 'cursor', in: landing, args: ['put', stage('sites/landing-v2', site), '--to', 'sites/landing-v2', '--generated', '--from', 'brand/Brand Guidelines.pdf', 'brand/hero.png', 'research/pricing-comparison.md'] },
  { at: day(-5, '15:35'), as: 'cursor', in: landing, args: ['say', 'deployable', 'sites/landing-v2'] },
  { at: day(-4, '09:15'), args: ['deploy', 'target', 'set', '--kind', 'cloudflare', '--host', 'space.example.com'] },
  { at: day(-4, '09:16'), args: ['deploy', 'publish', 'sites/landing-v2'] },
  { at: day(-4, '09:17'), args: ['deploy', 'publish', 'sites/docs'] },
  { at: day(-4, '09:17'), args: ['deploy', 'publish', 'sites/blog'] },
  imported(stage(told.smallStudio, downloads), told.smallStudio, day(-3, '15:40')),
  { at: day(-3, '16:05'), as: 'codex', in: interviews, args: ['start', told.interviewsTask] },
  { at: day(-3, '16:48'), as: 'codex', in: interviews, args: ['put', stage(told.interviewNotes, code), '--to', told.interviewNotes, '--generated', '--from', told.smallStudio] },
  { at: day(-3, '16:50'), as: 'codex', in: interviews, args: ['say', 'note', told.interviewNotes, told.interviewsNote] },
  { at: day(-2, '10:30'), args: ['agent', 'connect', 'voice-notes'] },
  { at: day(-1, '14:02'), as: 'claude-code', in: docs, args: ['start', told.docsTask] },
  { at: day(-1, '15:20'), as: 'claude-code', in: docs, args: ['put', stage('revised/sites/docs', code, 'sites/docs'), '--to', 'sites/docs', '--generated', '--from', told.interviewNotes, '--from-external', told.docsBasis, '--note', told.docsNote] },
  { at: ago(205), as: 'voice-notes', in: voice, args: ['start', told.voiceTask] },
  { at: ago(198), as: 'voice-notes', in: voice, args: ['put', stage(told.indieDesigner, home, `${told.transcripts}/${basename(told.indieDesigner)}`), '--to', told.indieDesigner, '--imported', '--source', told.recording] },
  { at: ago(110), as: 'codex', in: interviews, args: ['put', stage(`revised/${told.interviewNotes}`, code, `revised/${basename(told.interviewNotes)}`), '--to', told.interviewNotes, '--generated', '--from', told.smallStudio, told.indieDesigner, '--note', told.revisedNote] },
  { at: ago(150), as: 'cursor', in: landing, args: ['put', stage('sites/pricing', site), '--to', 'sites/pricing', '--generated', '--from', 'research/pricing-comparison.md', told.interviewNotes] },
  { at: ago(149), as: 'cursor', in: landing, args: ['say', 'deployable', 'sites/pricing'] },
  { at: ago(130), refuse: true, args: ['deploy', 'publish', 'sites/pricing'] },
  { at: ago(40), as: 'codex', in: interviews, args: ['ask', told.ask, 'plugin', 'enable', 'sync'] },
  { write: told.pricingNotes, text: told.edit },
]

await cli(['init', library])
for (const act of story) {
  if (act.write) {
    appendFileSync(join(library, act.write), act.text)
    continue
  }
  Object.assign(space, { refuse: act.refuse === true, refused: false })
  // A publish meant to be refused has to fail, and fail on the stand-in's refusal of its upload.
  await cli(act.args, act).then(
    (out) => (act.refuse ? Promise.reject(new Error(`the publish meant to be refused went through:\n${out}`)) : out),
    (error) => (act.refuse && space.refused ? error.message : Promise.reject(error)),
  )
}
space.refuse = false
// A folder of exported screens copied straight in, not registered: the library shows it and asks about it.
for (const [name, accent, lines] of [['screen-notebook.png', '#6fae7f', [520, 460, 500]], ['screen-search.png', '#d98e5f', [380, 540]], ['screen-export.png', '#3f7d5a', [480, 300, 420, 360]]]) drop(join(library, 'brand/exports'), name, screen(accent, lines))
// An agent that asks to connect, from the sentence on home: it waits ten minutes, so it is the last.
await cli(['pair', 'request', 'gemini-cli', told.pairing])

if (process.argv.includes('--library-only')) {
  space.close()
  console.log(`library in ${library}; HOME=${home}`)
  process.exit(0)
}

// ---- the pictures ----

/**
 * One picture: its name; the window's size in points, 1180 wide as the app opens, so the sidebar stays
 * beside a panel, and as tall as what it shows; the page's address fragment (- for home, tray for the
 * panel); JavaScript run before, the one polled until true, and after; - for none. What is polled
 * looks for the pages' classes and the story's own paths and names, never words of the app, so it
 * holds in every language.
 */
const icons = 'window.dispatchEvent(new CustomEvent("pneuma-shell", { detail: { command: "icons" } })), "icons"'
const tiles = '[...document.querySelectorAll(".tile[data-key]")]'
const shots = [
  ['home', '1180,850', '-', '-', 'document.querySelector(".asks-row") !== null && document.querySelector(".feed-row") !== null', '-'],
  ['library', '1180,765', 'view=ledger.items&view.dir=research&panel=item&panel.path=research/pricing-comparison.md', '-', 'document.querySelector(".detail")?.innerText.includes("paddle-pricing.html") === true', '-'],
  ['files', '1180,540', 'view=files&view.dir=brand', icons, `${tiles}.length > 5 && ${tiles}.every((t) => t.querySelector("img"))`, `${tiles}.find((t) => t.dataset.key.endsWith("hero.png"))?.dispatchEvent(new MouseEvent("click", { bubbles: true, metaKey: true })), "selected"`],
  ['deploy', '1180,520', 'view=deploy.sites', '-', 'document.body.innerText.includes("space.example.com")', '-'],
  ['agents', '1180,770', 'view=agents', '-', 'document.body.innerText.includes("voice-notes")', '-'],
  ['tray', '-', 'tray', '-', '-', '-'],
]
const list = join(work, 'shots.tsv')
writeFileSync(list, shots.map((s) => s.join('\t')).join('\n') + '\n')
await new Promise((resolve, reject) => {
  const child = spawn('sh', [join(repo, 'app/verify.sh'), 'pictures', library, raw, list], { env: { ...process.env, PICTURES_HOME: home, PNEUMA_BASE_LANG: lang }, stdio: ['ignore', 'inherit', 'inherit'] })
  child.on('close', (status) => (status === 0 ? resolve() : reject(new Error(`app/verify.sh pictures exited ${status}`))))
})
space.close()

// ---- into docs/assets, losslessly smaller ----

/**
 * The same picture in fewer bytes: each row filtered the way that usually deflates best (the least sum
 * of its bytes taken as signed), then deflated at level 9. The colour profile stays; the other
 * ancillary chunks go. The capture writes 8-bit RGBA without interlacing, and only that is taken.
 */
function repack(file) {
  const png = readFileSync(file)
  const kept = []
  const idat = []
  let header = null
  for (let at = 8; at < png.length; ) {
    const length = png.readUInt32BE(at)
    const type = png.toString('latin1', at + 4, at + 8)
    const data = png.subarray(at + 8, at + 8 + length)
    if (type === 'IHDR') header = data
    else if (type === 'IDAT') idat.push(data)
    else if (['iCCP', 'cICP', 'sRGB'].includes(type)) kept.push(chunk(type, data))
    at += 12 + length
  }
  if (header === null || header[8] !== 8 || header[9] !== 6 || header[12] !== 0) throw new Error(`${file}: not 8-bit RGBA without interlacing`)
  const [width, height] = [header.readUInt32BE(0), header.readUInt32BE(4)]
  const stride = width * 4
  const paeth = (a, b, c) => {
    const [pa, pb, pc] = [Math.abs(b - c), Math.abs(a - c), Math.abs(a + b - 2 * c)]
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c
  }
  const filtered = inflateSync(Buffer.concat(idat))
  const pixels = Buffer.alloc(stride * height)
  const out = Buffer.alloc((stride + 1) * height)
  const rows = Array.from({ length: 5 }, () => Buffer.alloc(stride))
  for (let y = 0; y < height; y++) {
    const at = y * stride
    /** What filter `type` predicts the byte at x of this row from: the byte to its left (a), the one above (b), and the one above that left one (c). */
    const predict = (type, x) => {
      const a = x >= 4 ? pixels[at + x - 4] : 0
      const b = y > 0 ? pixels[at - stride + x] : 0
      const c = x >= 4 && y > 0 ? pixels[at - stride + x - 4] : 0
      return type === 0 ? 0 : type === 1 ? a : type === 2 ? b : type === 3 ? (a + b) >> 1 : paeth(a, b, c)
    }
    const type = filtered[y * (stride + 1)]
    for (let x = 0; x < stride; x++) pixels[at + x] = filtered[y * (stride + 1) + 1 + x] + predict(type, x)
    const scores = rows.map((row, t) => {
      let score = 0
      for (let x = 0; x < stride; x++) {
        row[x] = pixels[at + x] - predict(t, x)
        score += row[x] < 128 ? row[x] : 256 - row[x]
      }
      return score
    })
    const best = scores.indexOf(Math.min(...scores))
    out[y * (stride + 1)] = best
    rows[best].copy(out, y * (stride + 1) + 1)
  }
  return Buffer.concat([PNG_SIGNATURE, chunk('IHDR', header), ...kept, chunk('IDAT', deflateSync(out, { level: 9, memLevel: 9 })), chunk('IEND', Buffer.alloc(0))])
}

// A locked or sleeping screen draws none of the app's windows: every capture is the same empty window,
// the dark one byte for byte the light one. Nothing is written then.
const pictures = readdirSync(raw).filter((f) => f.endsWith('.png')).sort()
const blank = pictures.filter((f) => f.endsWith('-dark.png') && readFileSync(join(raw, f)).equals(readFileSync(join(raw, f.replace(/-dark\.png$/, '-light.png')))))
if (blank.length > 0) throw new Error(`${blank.join(', ')}: the dark picture is the light one; the screen was locked or asleep, so nothing was drawn. Unlock it and run again.`)
mkdirSync(assets, { recursive: true })
for (const file of pictures) {
  const bytes = repack(join(raw, file))
  writeFileSync(join(assets, file), bytes)
  console.log(`${file}  ${Math.round(statSync(join(raw, file)).size / 1024)} KB captured, ${Math.round(bytes.length / 1024)} KB kept`)
}
if (keep) console.log(`library and pictures as captured in ${work}`)
else rmSync(work, { recursive: true, force: true })
