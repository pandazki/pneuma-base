import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { gallerySources } from '../src/gallery.js'
import { stageSkillsSession } from '../src/source.js'
import { listSkillsSessions } from '../src/catalog.js'

function gallery(mode: string, files: string[], manifests: Record<string, unknown>, root?: string) {
  return gallerySources(mode, [...Object.keys(manifests), ...files], root, async file => manifests[file])
}

it('preserves Sprite motion, prop and colourway identity while choosing one rendition per animation', async () => {
  const assets = [
    ['walk-webp', 'motions/walk/preview.webp'], ['walk-gif', 'motions/walk/preview.gif'], ['walk-frame-00', 'motions/walk/frames/00.png'],
    ['walk-night', 'motions/walk/variants/night/preview.gif'], ['pivot-00', 'motions/pivot/frames/00.png'],
    ['orbit-webm', 'motions/orbit/exports/orbit.webm'], ['item-ring', 'items/ring.png'], ['item-star', 'items/star.png'],
    ['draft-image', 'motions/draft/preview.gif'], ['raw-sheet', 'motions/walk/sheet-raw.png'], ['untrusted', '../outside.png'],
  ].map(([id, uri]) => ({ id, uri, status: 'ready' }))
  const project = { assets, sprite: { items: [
    { id: 'ring', label: 'Moon ring', image: 'item-ring', loop: 'orbit' }, { id: 'star', label: 'Star', image: 'item-star' },
  ], motions: [
    { id: 'walk', label: 'Moon walk', status: 'ready', gif: 'walk-gif', webp: 'walk-webp', frames: ['walk-frame-00'], variants: { Night: { gif: 'walk-night' } } },
    { id: 'pivot', label: 'Pivot', status: 'ready', frames: ['pivot-00'] }, { id: 'orbit', status: 'ready', exports: { webm: 'orbit-webm' } },
    { id: 'draft', status: 'processing', gif: 'draft-image' }, { id: 'outside', status: 'ready', gif: 'untrusted' },
    { id: 'missing', status: 'ready', gif: 'nonexistent' },
  ] } }
  const root = 'mascot'
  const got = await gallery('sprite', assets.map(a => root + '/' + a.uri), { 'mascot/project.json': project }, root)
  expect(got).toEqual([
    { path: 'mascot/motions/orbit/exports/orbit.webm', title: 'Moon ring' }, { path: 'mascot/items/star.png', title: 'Star' },
    { path: 'mascot/motions/walk/preview.webp', title: 'Moon walk', poster: 'mascot/motions/walk/frames/00.png' },
    { path: 'mascot/motions/walk/variants/night/preview.gif', title: 'Moon walk · Night' },
    { path: 'mascot/motions/pivot/frames/00.png', title: 'Pivot（首帧）' },
  ])
})

it('reads the take inventory named by a sticker pack before its first checkpoint and keeps finished alternates', async () => {
  const dir = await mkdtemp(join(process.env.PNEUMA_BASE_TEST_TMP ?? tmpdir(), 'gallery-sticker-'))
  const room = join(dir, 'work')
  const json = (path: string, data: unknown) => writeFile(path, JSON.stringify(data))
  try {
    await mkdir(join(dir, '.pneuma'), { recursive: true }); await mkdir(join(room, '.pneuma'), { recursive: true })
    await mkdir(join(room, 'stickers/s01'), { recursive: true })
    await json(join(dir, '.pneuma/sessions.json'), [{ id: room + '::sticker', mode: 'sticker', workspace: room }])
    await json(join(room, '.pneuma/session.json'), { mode: 'sticker' })
    await json(join(room, '.pneuma/history.json'), [{ role: 'assistant', content: [{ type: 'tool_use', name: 'Write', input: { file_path: join(room, 'pack.json') } }] }])
    await json(join(room, 'pack.json'), { stickers: [{ id: 's01', caption: 'Launch', take: 's01-take-2' }] })
    const assets = [1, 2, 3].map(n => ({ id: 's01-take-' + n, uri: 'stickers/s01/take-' + n + '.gif', status: n === 3 ? 'failed' : 'ready' }))
    await json(join(room, 'project.json'), { assets }); for (const a of assets) await writeFile(join(room, a.uri), 'gif')
    const [session] = await listSkillsSessions(dir, null)
    const [work] = await stageSkillsSession(session!, await mkdtemp(join(dir, 'stage-')))
    expect(work).toBeDefined()
    const got = await gallerySources('sticker', work!.metadata.files, undefined, async file => JSON.parse(await readFile(join(work!.source, 'content', file), 'utf8')))
    expect(got).toEqual([{ path: assets[1]!.uri, title: 'Launch' }, { path: assets[0]!.uri, title: 'Launch · #1' }])
  } finally { await rm(dir, { recursive: true, force: true }) }
})

it('collects named illustrations, timeline footage and rendered compositions without their construction assets', async () => {
  const rows = [{ items: [{ file: 'images/b.png', title: 'Two' }, { file: 'images/a.png', title: 'One' }] }]
  expect(await gallery('illustrate', ['images/a.png', 'images/b.png', 'images/test.png'], { 'manifest.json': { rows } })).toEqual([
    { title: 'Two', path: 'images/b.png' }, { title: 'One', path: 'images/a.png' },
  ])
  const assets = [{ id: 'shot', name: 'Orbital pass', uri: 'assets/shot.mp4' }, { id: 'test', uri: 'assets/draft.mp4' }]
  const composition = { tracks: [{ type: 'video', clips: [{ assetId: 'shot' }, { assetId: 'shot' }] }] }
  expect(await gallery('clipcraft', ['renders/final.mp4', ...assets.map(a => a.uri)], { 'project.json': { assets, composition } })).toEqual([
    { title: 'final', path: 'renders/final.mp4' }, { title: 'Orbital pass', path: 'assets/shot.mp4' },
  ])
  expect(await gallery('remotion', ['public/test.mp4', 'out/a.mp4', 'out/b.webm', 'out/sequence/0001.png', 'out/frames/a.png', 'out/a.tsx'], {})).toEqual([
    { title: 'a', path: 'out/a.mp4' }, { title: 'b', path: 'out/b.webm' },
  ])
  expect(await gallery('custom', ['a.gif', 'assets/b.webp', 'src/notes.webp'], {
    'manifest.json': { outputs: [{ file: 'assets/b.webp', title: 'Halo' }, '../other.gif'] },
  })).toEqual([{ path: 'assets/b.webp', title: 'Halo' }, { path: 'a.gif', title: 'a' }])
})

it('keeps each ready motion preview or first frame directly available beside a large archive', async () => {
  const dir = await mkdtemp(join(process.env.PNEUMA_BASE_TEST_TMP ?? tmpdir(), 'gallery-archive-'))
  const room = join(dir, 'room')
  const json = (path: string, data: unknown) => writeFile(path, JSON.stringify(data))
  try {
    await mkdir(join(dir, '.pneuma'), { recursive: true })
    await mkdir(join(room, '.pneuma'), { recursive: true })
    await mkdir(join(room, 'motions/a/frames'), { recursive: true })
    await mkdir(join(room, 'motions/b'), { recursive: true })
    await json(join(dir, '.pneuma/sessions.json'), [{ id: room + '::sprite', mode: 'sprite', workspace: room }])
    await json(join(room, '.pneuma/session.json'), { mode: 'sprite' })
    await json(join(room, '.pneuma/history.json'), [{ role: 'assistant', content: [{ type: 'tool_use', name: 'Write', input: { file_path: join(room, 'project.json') } }] }])
    const frames = Array.from({ length: 5000 }, (_, i) => ({ id: 'frame-' + i, uri: 'motions/a/frames/' + i + '.png' }))
    const loop = { id: 'b-webp', uri: 'motions/b/loop.webp' }
    await json(join(room, 'project.json'), { assets: [...frames, loop], sprite: { motions: [
      { id: 'a', label: 'Pivot', status: 'ready', frames: ['frame-4999', 'frame-21'] },
      { id: 'b', label: 'Orbit', status: 'ready', webp: 'b-webp' },
    ] } })
    await writeFile(join(room, loop.uri), 'webp')
    for (let i = 0; i < frames.length; i += 100) await Promise.all(frames.slice(i, i + 100).map(frame => writeFile(join(room, frame.uri), 'frame')))
    const [session] = await listSkillsSessions(dir, null)
    const [work] = await stageSkillsSession(session!, await mkdtemp(join(dir, 'stage-')))
    expect(work!.metadata.archive?.files).toBe(5002)
    expect(work!.metadata.files).toEqual(['motions/a/frames/4999.png', loop.uri, 'project.json'])
    expect(await readFile(join(work!.source, 'content', 'motions/a/frames/4999.png'), 'utf8')).toBe('frame')
  } finally { await rm(dir, { recursive: true, force: true }) }
})
