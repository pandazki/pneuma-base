import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { fingerprintOfManifest, type Fingerprint } from '@pneuma-base/kernel'
import { listSkillsSessions } from '../src/catalog.js'
import { stageSkillsSession } from '../src/source.js'

const roots: string[] = []
afterEach(async () => { for (const dir of roots.splice(0)) await rm(dir, { recursive: true, force: true }) })
const json = (path: string, data: unknown) => writeFile(path, JSON.stringify(data))
const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')

/** A quick session of `mode` whose viewer shows `viewer`, with `files` (relative to the workspace) written into it. */
async function stage(mode: string, viewer: object, files: Record<string, string | Buffer>, config: object = {}) {
  const home = await mkdtemp(join(tmpdir(), 'base-skills-publish-'))
  roots.push(home)
  const workspace = join(home, 'works')
  await mkdir(join(home, '.pneuma'))
  await mkdir(join(workspace, '.pneuma'), { recursive: true })
  await json(join(home, '.pneuma/sessions.json'), [{ id: workspace + '::' + mode, workspace, mode }])
  await json(join(workspace, '.pneuma/session.json'), { mode })
  await json(join(workspace, '.pneuma/config.json'), config)
  await json(join(workspace, '.pneuma/viewer-state.json'), viewer)
  for (const [path, data] of Object.entries(files)) {
    await mkdir(join(workspace, path, '..'), { recursive: true })
    await writeFile(join(workspace, path), data)
  }
  const [session] = await listSkillsSessions(home, null)
  return stageSkillsSession(session!, await mkdtemp(join(home, 'stage-')))
}

async function publishedFiles(source: string) {
  const dir = join(source, 'publish')
  const entries = await readdir(dir, { recursive: true, withFileTypes: true }).catch(() => [])
  return entries.filter(e => e.isFile()).map(e => relative(dir, join(e.parentPath, e.name))).sort()
}

/** The fingerprint the kernel checks when it places the staged directory: every file in it. */
async function directoryFingerprint(source: string) {
  const entries = await readdir(source, { recursive: true, withFileTypes: true })
  return fingerprintOfManifest(await Promise.all(entries.filter(e => e.isFile()).map(async e => {
    const path = join(e.parentPath, e.name)
    return { path: relative(source, path), fingerprint: createHash('sha256').update(await readFile(path)).digest('hex') as Fingerprint }
  })))
}

it("stages a deck as Skills' slide player, its local images inlined", async () => {
  const [work] = await stage('slide', { contentSet: 'deck' }, {
    'deck/manifest.json': JSON.stringify({ title: 'Quarterly', slides: [{ file: 'slides/one.html' }, { file: 'slides/two.html' }] }),
    'deck/theme.css': ':root { --color-bg: #ffffff; }',
    'deck/slides/one.html': '<h1>First slide</h1><img src="assets/dot.png">',
    'deck/slides/two.html': '<!DOCTYPE html><html><head></head><body class="dark"><p>Second slide</p></body></html>',
    'deck/assets/dot.png': png,
  }, { slideWidth: 1024, slideHeight: 768 })
  expect(work!.metadata.publish).toEqual(['index.html'])
  expect(await publishedFiles(work!.source)).toEqual(['index.html'])
  const player = await readFile(join(work!.source, 'publish/index.html'), 'utf8')
  expect(player).toContain('<title>Quarterly</title>')
  expect(player).toContain('var cur=0,total=2,W=1024,H=768;')
  expect(player).toContain('First slide')
  expect(player).toContain('Second slide')
  expect(player).toContain('<div class="slide-page dark" data-slide="1"></div>')
  expect(player).toContain('data:image/png;base64,' + png.toString('base64'))
  expect(player).not.toContain('assets/dot.png')
  expect(work!.fingerprint).toBe(await directoryFingerprint(work!.source))
})

it("stages a site of several pages as Skills' deploy does: an index of them and each page in the content set's folder", async () => {
  const [work] = await stage('webcraft', { contentSet: 'site' }, {
    'site/manifest.json': JSON.stringify({ title: 'Studio', pages: [{ file: 'index.html' }, { file: 'about-us.html' }] }),
    'site/index.html': '<link rel="stylesheet" href="style.css"><h1>Home</h1><a href="about-us.html">About</a>',
    'site/about-us.html': '<h1>About</h1>',
    'site/style.css': 'h1 { background: url(dot.png) }',
    'site/dot.png': png,
  })
  expect(work!.metadata.publish).toEqual(['index.html', 'site/about-us.html', 'site/index.html'])
  expect(await publishedFiles(work!.source)).toEqual(work!.metadata.publish)
  const index = await readFile(join(work!.source, 'publish/index.html'), 'utf8')
  expect(index).toContain('<title>Studio — Export</title>')
  expect(index).toContain('<a href="site/index.html" class="agg-card"><div class="agg-card-title">Index</div></a>\n<a href="site/about-us.html" class="agg-card"><div class="agg-card-title">About us</div></a>')
  expect(await readFile(join(work!.source, 'publish/site/index.html'), 'utf8'))
    .toBe(`<style>/* inlined: style.css */\nh1 { background: url("data:image/png;base64,${png.toString('base64')}") }\n</style><h1>Home</h1><a href="about-us.html">About</a>`)
  expect(await readFile(join(work!.source, 'publish/site/about-us.html'), 'utf8')).toBe('<h1>About</h1>')
  expect(work!.fingerprint).toBe(await directoryFingerprint(work!.source))
})

it('stages a site of one page as that page alone', async () => {
  const [work] = await stage('webcraft', { contentSet: 'site' }, {
    'site/manifest.json': JSON.stringify({ title: 'Card', pages: [{ file: 'card.html' }] }),
    'site/card.html': '<img src="dot.png">',
    'site/dot.png': png,
  })
  expect(work!.metadata.publish).toEqual(['index.html'])
  expect(await publishedFiles(work!.source)).toEqual(['index.html'])
  expect(await readFile(join(work!.source, 'publish/index.html'), 'utf8')).toBe(`<img src="data:image/png;base64,${png.toString('base64')}">`)
})

it("stages a brand book as Skills' deploy does: the mode's own page, as it is, alone", async () => {
  const page = '<!DOCTYPE html><html><body><img src="logo.png"><h1>Brand</h1></body></html>'
  const [work] = await stage('brand', { contentSet: 'book', file: 'brand-book.html' }, { 'book/brand.json': JSON.stringify({ title: 'Brand' }), 'book/brand-book.html': page, 'book/logo.png': png })
  expect(work!.metadata.publish).toEqual(['index.html'])
  expect(await readFile(join(work!.source, 'publish/index.html'), 'utf8')).toBe(page)
})

it("imports a work without publish/ when Skills would not deploy it: another mode, or a page Skills' export cannot find", async () => {
  const [kami] = await stage('kami', { contentSet: 'paper' }, {
    'paper/manifest.json': JSON.stringify({ title: 'Paper', pages: [{ file: 'index.html' }] }),
    'paper/index.html': '<h1>Paper</h1>',
  })
  const [site] = await stage('webcraft', { contentSet: 'site' }, {
    'site/manifest.json': JSON.stringify({ title: 'Draft', pages: [{ file: 'index.html' }, { file: 'gone.html' }] }),
    'site/index.html': '<h1>Home</h1>',
  })
  for (const work of [kami, site]) {
    expect(work!.metadata.files.length).toBeGreaterThan(0)
    expect(work!.metadata.publish).toBeUndefined()
    expect(await publishedFiles(work!.source)).toEqual([])
  }
})
