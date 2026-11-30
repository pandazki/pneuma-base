import { join } from 'node:path'
import { expect, tempDir, test, write } from './support.ts'

test('site tabs open the selected project work in place with its own pages, metadata and native action', async ({ pb, page }) => {
  const lib = join(tempDir(), 'library')
  pb.run(['init', lib, '--bare'])
  pb.run(['plugin', 'enable', 'pneuma-skills', '--library', lib])
  const group = 'Pneuma Skills/Exhibition'
  function save(group: string, file: string, title: string, session: string, mode = 'webcraft', project?: string) {
    const work = tempDir()
    write(work, 'work.json', JSON.stringify({ version: 1, sessionKey: session.repeat(64), title, mode, project, files: ['index.html'], sessionTitle: title + ' session' }))
    write(work, 'content/index.html', '<h1>' + title + '</h1>')
    pb.run(['put', work, '--to', group + '/' + file + '.pneuma-skills', '--generated', '--origin-ref', JSON.stringify({ namespace: 'pneuma-skills/session', id: session.repeat(64) }), '--library', lib])
  }
  save(group, 'catalog', 'Photo catalog', 'a', 'webcraft', 'Exhibition')
  save(group, 'visitors', 'Visitor guide', 'b', 'webcraft', 'Exhibition')
  save(group, 'slides', 'Presentation', 'c', 'slide', 'Exhibition')
  save(group, 'stray', 'Another project', 'd', 'webcraft', 'Studio')
  save('Pneuma Skills/Other', 'unrelated', 'Different folder', 'e', 'webcraft', 'Exhibition')
  const picked = group + '/visitors.pneuma-skills'
  const { url } = await pb.view(lib)
  await page.goto(url + '#view=files&view.dir=' + encodeURIComponent(group))
  await page.getByRole('main').getByText('catalog.pneuma-skills', { exact: true }).click()
  const panel = page.getByRole('complementary', { name: '详情' })
  const sites = panel.getByRole('tablist', { name: '站点' })
  await expect(sites.getByRole('tab')).toHaveCount(2)
  await expect(sites.getByRole('tab', { name: 'Photo catalog' })).toHaveAttribute('aria-selected', 'true')
  await sites.getByRole('tab', { name: 'Photo catalog' }).focus()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Enter')
  await expect(panel.frameLocator('iframe').getByRole('heading')).toHaveText('Visitor guide')
  await expect(sites.getByRole('tab', { name: 'Visitor guide' })).toHaveAttribute('aria-selected', 'true')
  await panel.getByRole('button', { name: '作品信息' }).click()
  await expect(panel.getByText('Visitor guide session')).toBeVisible()
  expect(new URLSearchParams(new URL(page.url()).hash.slice(1)).get('panel.path')).toBe(picked)
  await page.route('**/api/call', route => route.fulfill({ json: { tone: 'good', result: {}, text: 'ok' } }))
  const resume = page.waitForRequest(r => r.url().endsWith('/api/call') && r.postData()?.includes('session resume') === true)
  await panel.getByRole('button', { name: '在 Pneuma Skills 中继续' }).click()
  const [source] = (await resume).postDataJSON().call.args.flags.source
  expect(source.startsWith('revision:')).toBe(true)
  expect(JSON.parse(source.slice('revision:'.length))).toEqual([picked, expect.any(String)])
  await page.goto(url + '#view=pneuma-skills.work&view.path=' + encodeURIComponent(picked))
  const main = page.getByRole('main')
  await main.getByRole('tablist', { name: '站点' }).getByRole('tab', { name: 'Photo catalog' }).click()
  await expect(main.frameLocator('iframe').getByRole('heading')).toHaveText('Photo catalog')
  await expect(page.getByRole('complementary', { name: '详情' })).toHaveCount(0)
})

test('collected project site tabs follow a moved work, omit archived sites and separate unrelated quick sessions', async ({ pb, page }) => {
  const lib = join(tempDir(), 'library')
  pb.run(['init', lib])
  const project = tempDir()
  function site(workspace: string, state: string, title: string) {
    write(workspace, 'release/manifest.json', JSON.stringify({ title, pages: ['index.html'] }))
    write(workspace, 'release/index.html', '<h1>' + title + '</h1>')
    write(state, 'session.json', JSON.stringify({ mode: 'webcraft', createdAt: 1790000000000 }))
    write(state, 'viewer-state.json', JSON.stringify({ contentSet: 'release', file: 'index.html' }))
  }
  const sessions = ['Launch', 'Field notes'].map(title => {
    const room = join(project, '.pneuma/sessions', title)
    site(room, room, title)
    return { id: project + '::' + title, kind: 'project', projectRoot: project, sessionId: title, mode: 'webcraft' }
  })
  const quick = ['Idea A', 'Idea B'].map(title => {
    const workspace = tempDir()
    site(workspace, join(workspace, '.pneuma'), title)
    return { id: workspace + '::webcraft', kind: 'quick', workspace, mode: 'webcraft' }
  })
  write(pb.home, '.pneuma/sessions.json', JSON.stringify({ projects: [{ root: project, displayName: 'Studio' }], sessions: [...sessions, ...quick] }))
  const { url } = await pb.view(lib)
  const at = (path: string) => url + '#view=pneuma-skills.work&view.path=' + encodeURIComponent(path)
  const scope = 'Pneuma Skills/Studio/'
  await page.goto(at(scope + 'Launch.pneuma-skills'))
  const sites = page.getByRole('tablist', { name: '站点' })
  await expect(sites.getByRole('tab')).toHaveCount(2, { timeout: 12_000 })
  const moved = 'Bookshelf/Notes.pneuma-skills'
  pb.run(['put', scope + 'Field notes.pneuma-skills', '--to', moved, '--library', lib])
  await page.reload()
  await sites.getByRole('tab', { name: 'Field notes' }).click()
  await expect(page.frameLocator('iframe').getByRole('heading')).toHaveText('Field notes')
  expect(new URLSearchParams(new URL(page.url()).hash.slice(1)).get('view.path')).toBe(moved)
  await sites.getByRole('tab', { name: 'Launch' }).click()
  await expect(page.frameLocator('iframe').getByRole('heading')).toHaveText('Launch')
  pb.run(['archive', moved, '--library', lib])
  await page.reload()
  await expect(page.frameLocator('iframe').getByRole('heading')).toHaveText('Launch')
  await expect(sites).toHaveCount(0)
  await page.goto(at('Pneuma Skills/Quick Sessions/Idea A.pneuma-skills'))
  await expect(page.frameLocator('iframe').getByRole('heading')).toHaveText('Idea A')
  await expect(sites).toHaveCount(0)
})
