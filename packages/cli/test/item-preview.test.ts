// An item drawn by its plugin's own component where the host shows it, over HTTP as the desk panel asks:
// the Pneuma Skills plugin presents a saved deck with its component, the deck's pages and its web root,
// and a work it draws no deck, site or gallery of with nothing. Each page's component block is
// packages/kernel/test/viewer.test.ts's; the route's shape for any plugin, packages/viewer/test/server.test.ts's.
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { startServer } from '@pneuma-base/viewer'
import { describe, expect, it } from 'vitest'
import { builtinPlugins } from '../dist/plugins.js'
import { sandbox, tempDir } from './helpers.js'

const write = (root: string, path: string, content: string) => {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), content)
}

describe('a Pneuma Skills work on the desk panel', () => {
  it('a deck is drawn by the plugin’s component from its pages and web root; a note is not', async () => {
    const sb = sandbox()
    const lib = join(tempDir(), 'lib')
    expect(sb.run(['init', lib, '--bare']).code).toBe(0)
    expect(sb.run(['plugin', 'enable', 'pneuma-skills', '--library', lib]).code).toBe(0)
    const deck = tempDir()
    write(deck, 'work.json', JSON.stringify({ version: 1, sessionKey: 'd'.repeat(64), title: 'Proposal', mode: 'slide', files: ['manifest.json', 'a.html', 'b.html', 'design_outline.md'] }))
    write(deck, 'content/manifest.json', JSON.stringify({ slides: [{ file: 'b.html', title: 'Cover' }, { file: 'a.html', title: 'Results' }] }))
    write(deck, 'content/a.html', '<h1>Results</h1>')
    write(deck, 'content/b.html', '<h1>Cover</h1>')
    write(deck, 'content/design_outline.md', '# Outline')
    const note = tempDir()
    write(note, 'work.json', JSON.stringify({ version: 1, sessionKey: 'e'.repeat(64), title: 'Notes', mode: 'doc', files: ['notes.txt'] }))
    write(note, 'content/notes.txt', 'Reference notes')
    for (const [from, to] of [[deck, 'deck.pneuma-skills'], [note, 'notes.pneuma-skills']]) expect(sb.run(['put', from as string, '--to', to as string, '--generated', '--library', lib]).code).toBe(0)

    const server = await startServer({ dir: lib, builtins: builtinPlugins, home: join(sb.home, '.pneuma-base'), env: {}, port: 0 })
    try {
      const get = (path: string) => fetch(`http://127.0.0.1:${server.port}${path}`, { headers: { 'x-pneuma-token': server.token } })
      const answer = await (await get('/api/item-preview?path=deck.pneuma-skills')).json() as { web: string; webRoot: string }
      expect(answer).toMatchObject({
        plugin: 'pneuma-skills',
        web: '/plugin-ui/pneuma-skills/preview.js',
        mac: null,
        data: { kind: 'deck', pages: [{ file: 'b.html', title: 'Cover' }, { file: 'a.html', title: 'Results' }], canvas: { width: 1280, height: 720 }, labels: { previous: '上一页', next: '下一页', choose: '选择页面' } },
        webRoot: expect.stringMatching(/^\/work-preview\//),
        text: 'Proposal',
      })
      expect(await (await get(`${answer.webRoot}b.html?canvas=1`)).text()).toContain('<h1>Cover</h1>')
      expect(await (await get(answer.web)).text()).toMatch(/^export function mount\(/m)
      expect(await (await get('/api/item-preview?path=notes.pneuma-skills')).json()).toBeNull()

      // The item panel draws the same deck with the same component, and says it in words.
      const panel = await (await get('/api/view?view=item&path=deck.pneuma-skills')).json() as { blocks: unknown }
      const blocks = JSON.stringify(panel.blocks)
      expect(blocks).toContain('"kind":"component","module":"preview.js","path":"deck.pneuma-skills"')
      expect(blocks).toContain('幻灯片，共 2 页：Cover、Results')
    } finally {
      await server.close()
    }
  })
})
