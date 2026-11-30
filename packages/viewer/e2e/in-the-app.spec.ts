// The page inside the Mac app, which talks to the app by messages: the drop area asks the app to choose
// files for inbox/; what the app says it did shows as a notice, and a link it hands over opens; the menu
// bar panel lays out the library, what waits for the owner decided right there, and the latest rows one
// line each, and asks the app for its window and its menu; the desktop panel lays out the latest items
// and rows, and asks the app to open an item and to drag it out. HOME is the test's own, with the product
// folders the test makes, and PATH has no agent program on it.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, tempDir, test, write } from './support.ts'

test('in the app: the drop area, what the app tells the page, the menu bar panel and the desktop panel', async ({ page, pb }) => {
  const env = { PATH: `${tempDir('pb-e2e-bin-')}:/usr/bin:/bin` }
  mkdirSync(join(pb.home, '.claude'), { recursive: true })
  const lib = join(tempDir(), '我的库')
  pb.run(['init', lib], { env })
  const { url } = await pb.view(lib, { env })
  await page.addInitScript(() => {
    const sent: unknown[] = []
    ;(window as unknown as { sent: unknown[] }).sent = sent
    ;(window as unknown as { webkit: unknown }).webkit = { messageHandlers: { shell: { postMessage: (m: unknown) => sent.push(m) } } }
  })
  const sent = () => page.evaluate(() => (window as unknown as { sent: unknown[] }).sent)

  // A new library: the drop area of 快速开始 asks the app to choose files to put into inbox/, and names no command.
  await page.goto(`${url}&shell=mac`)
  const start = page.getByRole('main').getByRole('region', { name: '快速开始' })
  await start.getByRole('button', { name: /添加第一个条目/ }).click()
  const drop = start.getByRole('button', { name: /将文件或文件夹拖到此处/ })
  await expect(drop).toContainText('inbox/')
  await expect(start).not.toContainText('pneuma-base put')
  await drop.click()
  expect(await sent()).toContainEqual({ type: 'choose', to: 'inbox' })

  // What the app says it did is a notice; a link it hands over opens that page.
  const tell = (detail: unknown) => page.evaluate((d) => window.dispatchEvent(new CustomEvent('pneuma-shell', { detail: d })), detail)
  await tell({ notice: { tone: 'good', text: '已添加 inbox/paper.pdf' } })
  await expect(page.getByRole('status')).toContainText('已添加 inbox/paper.pdf')
  await tell({ link: { view: 'agents', params: {}, target: 'main' } })
  await expect(page.getByRole('main').getByRole('heading', { level: 1, name: 'Agent' })).toBeVisible()

  // Weeks later: four deployable sites nobody published, and two notes.
  pb.run(['--library', lib, 'plugin', 'enable', 'deploy'], { env })
  pb.run(['--library', lib, 'deploy', 'target', 'set', '--kind', 'folder', '--to', join(tempDir('pb-e2e-www-'), 'www')], { env })
  pb.run(['--library', lib, 'agent', 'connect', 'claude-code'], { env })
  const site = tempDir('pb-e2e-site-')
  const sites = { ...env, PNEUMA_BASE_SESSION: 'sites' }
  for (const name of ['shop', 'blog', 'docs', 'notes']) {
    write(site, `${name}/index.html`, `<h1>${name}</h1>`)
    pb.run(['@claude-code', 'put', name, '--to', `sites/${name}`, '--generated'], { cwd: site, env: sites })
    pb.run(['@claude-code', 'say', 'deployable', `sites/${name}`], { cwd: site, env: sites })
  }
  for (const name of ['a', 'b']) pb.run(['@claude-code', 'put', '-', '--to', `notes/${name}.md`, '--generated'], { input: `# ${name}\n`, env: { ...env, PNEUMA_BASE_SESSION: 'notes' } })

  // The menu bar panel: the library, what waits with its count, the latest rows one line each; no text button but the answers.
  await page.setViewportSize({ width: 340, height: 640 })
  await page.goto(`${url}&shell=mac&panel=tray`)
  const panel = page.locator('.tray')
  await expect(panel.getByRole('link', { name: '我的库' })).toBeVisible()
  await expect(panel.locator('.tray-head').getByRole('img', { name: /4/ })).toHaveText('4')
  expect(await panel.locator('button').evaluateAll((els) => els.filter((b) => !b.closest('.asks-answers') && b.textContent?.trim()).length)).toBe(0)
  const decide = panel.getByRole('region', { name: '待处理' })
  await expect(decide.locator('.asks-row')).toHaveCount(3)
  await expect(decide.getByRole('link', { name: /1/ })).toBeVisible()
  // What happened: one line each, the item by its name; that a deployable site was declared is not a row.
  const latest = panel.getByRole('region', { name: '最近动态' })
  await expect(latest.getByRole('listitem')).toHaveCount(6)
  await expect(latest.getByRole('listitem').first().locator('.feed-name')).toHaveText('b.md')
  expect(Math.max(...(await latest.getByRole('listitem').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height))))).toBeLessThanOrEqual(34)
  await expect.poll(sent).toContainEqual({ type: 'waiting', count: 4 })

  // Decided right there; the app hears the new count. The head asks the app for its window and its menu.
  await decide.getByRole('button', { name: '发布', exact: true }).first().click()
  await expect.poll(sent).toContainEqual({ type: 'waiting', count: 3 })
  await panel.getByRole('button', { name: '打开主窗口' }).click()
  await panel.getByRole('button', { name: '更多' }).click()
  await panel.getByRole('link', { name: '我的库' }).click()
  const messages = await sent()
  expect(messages).toContainEqual({ type: 'open' })
  expect(messages).toContainEqual({ type: 'open', link: { view: 'home', params: {}, target: 'main' } })
  expect(messages.some((m) => (m as { type: string }).type === 'panel-menu')).toBe(true)
  expect(messages.some((m) => (m as { type: string }).type === 'height')).toBe(true)

  // The desktop panel, on no ground of its own (the app's glass is under it): the latest items, each
  // opening its panel and dragged out by its path, and the latest rows of what happened one line each.
  await page.goto(`${url}&shell=mac&panel=desk`)
  const desk = page.locator('.desk')
  await expect(desk.getByRole('link', { name: '我的库' })).toBeVisible()
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgba(0, 0, 0, 0)')
  const items = desk.getByRole('region', { name: '最新条目' }).locator('.desk-item')
  await expect(items).toHaveCount(6)
  const path = await items.first().getAttribute('data-tip')
  await items.first().click()
  await items.first().dispatchEvent('dragstart')
  expect(await sent()).toEqual(expect.arrayContaining([{ type: 'open', link: { view: 'item', params: { path }, target: 'panel' } }, { type: 'drag', paths: [path] }]))
  await expect(desk.getByRole('region', { name: '最近动态' }).getByRole('listitem')).toHaveCount(6)
  await expect(desk.locator('.desk-foot')).toHaveText('拖到此处的文件记为我导入')
})
