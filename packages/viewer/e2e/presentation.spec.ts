// A plugin's own page in a sandboxed frame, whose actions take the same confirmed path as a button's and
// which fails alone when it never says it is ready; and when a view is asked for again, and what the page
// does when its server stops.
import { join } from 'node:path'
import { expect, frames, tempDir, test, write, type Cli } from './support.ts'

const FRAME = 'iframe[title="插件 pager 的页面"]'

/** A bare library with the test plugin pager, and its view server. */
async function pagerLibrary(pb: Cli): Promise<{ url: string; stop(): Promise<void> }> {
  const lib = join(tempDir(), 'lib')
  pb.run(['init', lib, '--bare'], { testPlugins: true })
  pb.run(['plugin', 'enable', 'pager', '--library', lib], { testPlugins: true })
  write(lib, 'pager.md', 'pager 预览的内容')
  return pb.view(lib, { testPlugins: true })
}

test('a plugin’s own page gets its data and the scheme, runs a declared action through the confirmation and sees the new data, and nothing more; one that never says it is ready fails alone', async ({ page, pb }) => {
  const { url } = await pagerLibrary(pb)
  const calls: string[] = []
  page.on('request', (r) => {
    if (new URL(r.url()).pathname === '/api/call') calls.push(r.postData() ?? '')
  })
  // The page's clock, so the time a frame has to say it is ready passes at once.
  await page.clock.install()
  await page.goto(`${url}#view=pager.new`)
  const frame = page.locator('main').frameLocator(FRAME).first()
  await expect(frame.locator('#count')).toHaveText('0')
  await expect(frame.locator('#note')).toHaveText('插件自己画的一页')
  await expect(frame.locator('#scheme')).toHaveText('浅色')
  const surface = () => frame.locator('.card').evaluate((el) => getComputedStyle(el).backgroundColor)
  const light = await surface()

  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(frame.locator('#scheme')).toHaveText('深色')
  await expect.poll(surface).not.toBe(light)
  await page.emulateMedia({ colorScheme: 'light' })
  await expect(frame.locator('#scheme')).toHaveText('浅色')

  // An action the block did not declare, and a message from somewhere else, do nothing.
  await frame.getByRole('button', { name: '做没声明的事' }).click()
  await page.evaluate(() => window.postMessage({ pneuma: 1, type: 'run', name: 'bump' }, '*'))
  await frames(page)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(calls).toEqual([])

  // A declared one asks its own question, runs through the faces, and the frame sees the refetched data.
  await frame.getByRole('button', { name: '加一' }).click()
  const dialog = page.getByRole('dialog', { name: '加一' })
  await expect(dialog).toContainText('把计数加一？')
  await dialog.getByRole('button', { name: '加一' }).click()
  await expect(page.getByRole('status')).toContainText('计数是 1')
  await expect(frame.locator('#count')).toHaveText('1')
  expect(calls.map((c) => JSON.parse(c))).toMatchObject([{ call: { face: 'owner', command: 'pager bump' }, confirmed: true }])
  const inside = page.frames().find((f) => f.url().includes('/plugin-ui/pager/counter.html'))
  const held = await inside?.evaluate(() => JSON.stringify((window as unknown as { lastMessage: unknown }).lastMessage))
  expect(held).toContain('"label":"加一"')
  expect(held).not.toContain('pager bump')
  // Nor the API's token: not in its address, not in its referrer.
  const seen = await inside?.evaluate(() => `${location.href} ${document.referrer}`)
  expect(seen).toContain('/plugin-ui/pager/counter.html')
  expect(seen).not.toContain(new URL(url).searchParams.get('token') ?? 'no token')

  // The page's other frame never says it is ready: once its time is up, it alone says so, naming the plugin and its file.
  await page.clock.runFor(5_000)
  const failed = page.getByRole('main').getByRole('alert').filter({ hasText: 'missing.html' })
  await expect(failed).toContainText('pager')
  await expect(frame.locator('#count')).toHaveText('1')
  await expect(page.getByRole('main').getByText('第 2 版')).toBeVisible()

  // In its section of the item panel.
  await page.getByRole('region', { name: '站点' }).getByRole('row', { name: /短地址/ }).getByRole('cell').first().click()
  const panel = page.getByRole('complementary', { name: '详情' })
  await expect(panel.getByTestId('panel-title')).toHaveText('pager.md')
  await expect(panel.frameLocator(FRAME).locator('#note')).toHaveText('面板里的 pager.md')

  // It may open a view.
  await frame.getByRole('button', { name: '打开文件页' }).click()
  await expect(page.getByRole('heading', { level: 1, name: '文件' })).toBeVisible()
})

test('a view without refresh is not asked for again while nothing changes; one with refresh is, at its pace; when the server stops, the page says so and keeps what it showed', async ({ page, pb }) => {
  const server = await pagerLibrary(pb)
  const asked: string[] = []
  let polled = 0
  page.on('request', (r) => {
    const u = new URL(r.url())
    if (u.pathname === '/api/view') asked.push(u.searchParams.get('view') ?? '')
  })
  page.on('response', (r) => {
    if (new URL(r.url()).pathname === '/api/rev') polled++
  })
  // The page's clock, so seven seconds pass at once: the shortest pace a view may ask for is five.
  await page.clock.install()
  await page.goto(`${server.url}#view=pager.still&panel=pager.ticking`)
  const still = page.getByRole('heading', { level: 1, name: '不自己更新的页' })
  await expect(still).toBeVisible()
  await expect(page.getByRole('complementary', { name: '详情' }).getByTestId('panel-title')).toHaveText('自己更新的页')
  await expect.poll(() => polled).toBeGreaterThanOrEqual(1)
  const before = polled
  await page.clock.runFor(7_000)
  // The page asked three times in those seconds whether the library changed, and had its answers.
  await expect.poll(() => polled).toBeGreaterThanOrEqual(before + 3)
  await frames(page)
  expect(asked.filter((v) => v === 'pager.still')).toHaveLength(1)
  expect(asked.filter((v) => v === 'pager.ticking').length).toBeGreaterThanOrEqual(2)

  // The server stops: at its next question the page says it cannot reach it, and what it showed stays.
  await server.stop()
  await page.clock.runFor(2_000)
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(still).toBeVisible()
})
