// Files behave as a file manager's do, in a browser: selection by mouse and keys, Space the page's own
// preview, sorting from the column heads and the head's menu, folders opened and left by keys and the
// path bar, a folder as a list or as icons kept for the page, a rectangle drawn among the icons; and the
// context menu with the library's own actions: archive, move, rename in place.
import { utimesSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator } from '@playwright/test'
import { cutTexts, expect, png, tempDir, test, write, type Cli } from './support.ts'

/** A library with the ledger: three files and two folders in `inbox/`, an image among them, the files changed a day apart; a fresh file at the root. */
async function library(pb: Cli): Promise<{ url: string; lib: string }> {
  const lib = join(tempDir(), 'lib')
  write(lib, 'inbox/b-notes.md', '# notes\n')
  write(lib, 'inbox/c-picture.png', png(64, 40, [200, 80, 40]))
  write(lib, 'inbox/a-report.pdf', `%PDF-1.4 ${'x'.repeat(4000)}`)
  write(lib, 'inbox/deeper/inner/z.md', 'deep\n')
  write(lib, 'fresh.md', 'x\n')
  pb.run(['init', lib])
  for (const f of ['inbox/b-notes.md', 'inbox/c-picture.png', 'inbox/a-report.pdf', 'inbox/deeper/inner/z.md', 'fresh.md']) pb.run(['--library', lib, 'put', f, '--imported'])
  const day = 86_400
  const now = Date.now() / 1000
  utimesSync(join(lib, 'inbox/a-report.pdf'), now - 3 * day, now - 3 * day)
  utimesSync(join(lib, 'inbox/b-notes.md'), now - 1 * day, now - 1 * day)
  utimesSync(join(lib, 'inbox/c-picture.png'), now - 2 * day, now - 2 * day)
  pb.run(['--library', lib, 'check'])
  return { url: (await pb.view(lib)).url, lib }
}

const names = async (rows: Locator) => (await rows.allInnerTexts()).map((t) => t.split('\n')[0]?.trim())

test('a folder by mouse and keys: selection, Space, sorting, folders in and out, list or icons kept, a rectangle among the icons', async ({ page, pb }) => {
  const { url } = await library(pb)
  await page.goto(`${url}#view=files&view.dir=inbox`)
  const main = page.getByRole('main')
  const row = (name: RegExp) => main.getByRole('row', { name })
  const selected = main.locator('tr[aria-selected="true"]')
  const rows = main.locator('tbody tr[data-key]')

  // A click selects a file and shows it in the panel; a folder is only selected.
  await row(/b-notes\.md/).click()
  await expect(selected).toHaveCount(1)
  await expect(page.getByRole('complementary').getByRole('heading', { name: 'b-notes.md' })).toBeVisible()
  await row(/deeper/).click()
  await expect(row(/deeper/)).toHaveAttribute('aria-selected', 'true')
  await expect(page).toHaveURL(/view\.dir=inbox(&|$)/)
  await row(/a-report\.pdf/).click({ modifiers: ['Meta'] })
  expect(await names(selected)).toEqual(['a-report.pdf', 'deeper/'])
  await row(/b-notes\.md/).click()
  await row(/deeper/).click({ modifiers: ['Shift'] })
  expect(await names(selected)).toHaveLength(3)
  await page.keyboard.press('Meta+a')
  await expect(selected).toHaveCount(4)

  // Arrows move the selection, Shift with them stretches it; letters typed go to the first name they start.
  await row(/a-report\.pdf/).click()
  await page.keyboard.press('ArrowDown')
  expect(await names(selected)).toEqual(['b-notes.md'])
  await page.keyboard.press('Shift+ArrowDown')
  expect(await names(selected)).toEqual(['b-notes.md', 'c-picture.png'])
  await page.keyboard.type('de')
  expect(await names(selected)).toEqual(['deeper/'])

  // Space shows the page's own preview of an image, drawn at its size; arrows follow the selection; Escape closes it.
  await row(/c-picture\.png/).click()
  await page.keyboard.press('Space')
  const image = page.getByRole('dialog', { name: 'c-picture.png' }).getByRole('img', { name: 'inbox/c-picture.png' })
  await expect(image).toBeVisible()
  await expect.poll(() => image.evaluate((img: HTMLImageElement) => [img.naturalWidth, img.naturalHeight])).toEqual([64, 40])
  await page.keyboard.press('ArrowUp')
  await expect(page.getByRole('dialog', { name: 'b-notes.md' }).getByRole('heading', { name: 'notes' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)

  // 修改时间 first shows the newest; again, the oldest.
  const changed = main.getByRole('columnheader', { name: '修改时间' })
  await changed.getByRole('button').click()
  await expect(changed).toHaveAttribute('aria-sort', 'descending')
  await expect.poll(() => names(rows)).toEqual(['deeper/', 'b-notes.md', 'c-picture.png', 'a-report.pdf'])
  await changed.getByRole('button').click()
  const oldestFirst = ['a-report.pdf', 'c-picture.png', 'b-notes.md', 'deeper/']
  await expect.poll(() => names(rows)).toEqual(oldestFirst)

  // A double-click on a folder opens it, as ⌘↓ does; the path bar leads back, with back, forward and ⌘↑.
  const bar = main.getByRole('navigation', { name: '位置' })
  await row(/deeper/).dblclick()
  await row(/inner/).click()
  await page.keyboard.press('Meta+ArrowDown')
  await expect(row(/z\.md/)).toBeVisible()
  await expect(bar.getByRole('listitem')).toHaveText(['文件', 'inbox', 'deeper', 'inner'])
  await bar.getByRole('button', { name: 'inbox' }).click()
  await expect(bar.getByRole('heading', { level: 1 })).toHaveText('inbox')
  await bar.getByRole('button', { name: '后退' }).click()
  await expect(bar.getByRole('heading', { level: 1 })).toHaveText('inner')
  await bar.getByRole('button', { name: '前进' }).click()
  await expect(bar.getByRole('heading', { level: 1 })).toHaveText('inbox')
  // The sort is kept for the page.
  await expect.poll(() => names(rows)).toEqual(oldestFirst)

  // As icons: an image is its own thumbnail, through the file route; other files and folders are icons by type; sorted the same way.
  const looks = main.getByRole('radiogroup', { name: '显示方式' })
  await looks.getByRole('radio', { name: '图标' }).click()
  const grid = main.getByRole('listbox', { name: '文件' })
  const tiles = grid.getByRole('option')
  const tileNames = async () => (await tiles.allInnerTexts()).map((t) => t.trim())
  await expect.poll(tileNames).toEqual(oldestFirst.map((n) => n.replace(/\/$/, '')))
  await expect(grid.getByRole('option', { name: 'c-picture.png' }).locator('img')).toHaveAttribute('src', /\/api\/file\?path=inbox%2Fc-picture\.png/)
  await expect(grid.getByRole('option', { name: 'b-notes.md' }).locator('img')).toHaveCount(0)
  await expect(main.getByRole('table')).toHaveCount(0)
  // The head's menu: by kind, folders first, then by extension.
  await main.getByRole('button', { name: /^排序/ }).click()
  await page.getByRole('menuitem', { name: '类型' }).click()
  await expect.poll(tileNames).toEqual(['deeper', 'b-notes.md', 'a-report.pdf', 'c-picture.png'])

  // A rectangle drawn from below the tiles selects what it covers; with ⌘ it adds to what was selected.
  const boxes = await Promise.all([0, 1, 3].map(async (i) => (await tiles.nth(i).boundingBox()) as { x: number; y: number; width: number; height: number }))
  const [t0, t1, t3] = boxes as [(typeof boxes)[0], (typeof boxes)[0], (typeof boxes)[0]]
  const below = Math.max(t0.y, t1.y, t3.y) + t0.height + 6
  await page.mouse.move(t0.x + 10, below)
  await page.mouse.down()
  await page.mouse.move(t1.x + t1.width - 10, t0.y + t0.height / 2, { steps: 5 })
  await page.mouse.up()
  const chosen = grid.locator('[aria-selected="true"]')
  await expect(chosen).toHaveText(['deeper', 'b-notes.md'])
  await page.keyboard.down('Meta')
  await page.mouse.move(t3.x + t3.width - 10, below)
  await page.mouse.down()
  await page.mouse.move(t3.x + 10, t3.y + t3.height / 2, { steps: 5 })
  await page.mouse.up()
  await page.keyboard.up('Meta')
  await expect(chosen).toHaveText(['deeper', 'b-notes.md', 'c-picture.png'])

  // Icons are kept for this page on this machine: a reload and another folder of it still show icons; another page lists.
  await page.reload()
  await expect(tiles).toHaveCount(4)
  await page.goto(`${url}#view=files`)
  await expect(grid.getByRole('option', { name: 'inbox' })).toBeVisible()
  await page.goto(`${url}#view=archive`)
  await expect(grid).toHaveCount(0)
  // ⌘1 and ⌘2 choose too.
  await page.goto(`${url}#view=files&view.dir=inbox`)
  await grid.getByRole('option', { name: 'b-notes.md' }).click()
  await page.keyboard.press('Meta+1')
  await expect(row(/b-notes\.md/)).toBeVisible()
  await expect(looks.getByRole('radio', { name: '列表' })).toHaveAttribute('aria-checked', 'true')
  await page.keyboard.press('Meta+2')
  await expect(tiles).toHaveCount(4)
  await expect(looks.getByRole('radio', { name: '图标' })).toHaveAttribute('aria-checked', 'true')
  // ⌘↑ goes up a folder.
  await grid.getByRole('option', { name: 'deeper' }).click()
  await page.keyboard.press('Meta+ArrowUp')
  await expect(bar.getByRole('heading', { level: 1 })).toHaveText('文件')
})

test('the context menu: the library’s archive, move and rename in place; a time from today stays whole as the page’s clock moves it on', async ({ page, pb }) => {
  const { url, lib } = await library(pb)
  await page.clock.install()
  await page.goto(`${url}#view=files`)
  const main = page.getByRole('main')
  const row = (name: RegExp) => main.getByRole('row', { name })

  // 刚刚 becomes 2 分钟前, and the column keeps it whole.
  await expect(row(/fresh\.md/)).toContainText('刚刚')
  await page.clock.runFor(130_000)
  await expect(row(/fresh\.md/)).toContainText('2 分钟前')
  expect(await cutTexts(main.getByRole('table'))).toEqual([])

  await page.goto(`${url}#view=files&view.dir=inbox`)
  await row(/a-report\.pdf/).click({ button: 'right' })
  const menu = page.getByRole('menu', { name: '所选文件' })
  await expect(menu.getByRole('menuitem')).toHaveText(['快速查看空格', '复制路径', '用选中的 1 个条目新建会话…', '归档', '移动…', '重命名', '删除'])
  await menu.getByRole('menuitem', { name: '归档' }).click()
  await expect(row(/a-report\.pdf/)).toHaveCount(0)
  expect(pb.run(['--library', lib, 'inspect', '_archive/inbox/a-report.pdf']).stdout).toContain('a-report.pdf')

  // Renamed in place: the name's part before its extension is chosen; Return keeps the new name, a move recorded as one.
  await row(/b-notes\.md/).click({ button: 'right' })
  await menu.getByRole('menuitem', { name: '重命名' }).click()
  const field = main.getByRole('textbox', { name: '新名称' })
  await expect(field).toHaveValue('b-notes.md')
  await page.keyboard.type('notes')
  await page.keyboard.press('Enter')
  await expect(row(/notes\.md/)).toBeVisible()
  await expect(row(/b-notes\.md/)).toHaveCount(0)
  // The library's move: the item keeps where it came from.
  expect(pb.run(['--library', lib, 'inspect', 'inbox/notes.md']).stdout).toContain('导入 · 所有者')

  // F2 renames too; Escape leaves the name as it was. Several selected: only what applies to all.
  await row(/c-picture\.png/).click()
  await page.keyboard.press('F2')
  await page.keyboard.press('Escape')
  await expect(row(/c-picture\.png/)).toBeVisible()
  await row(/notes\.md/).click({ modifiers: ['Meta'] })
  await row(/notes\.md/).click({ button: 'right' })
  await expect(menu.getByRole('menuitem')).toHaveText(['快速查看空格', '复制路径', '用选中的 2 个条目新建会话…', '归档'])
  await page.keyboard.press('Escape')

  // 移动… asks where from the library's folders, starting from where it is: its folder chosen, its name kept.
  await row(/c-picture\.png/).click()
  await row(/c-picture\.png/).click({ button: 'right' })
  await menu.getByRole('menuitem', { name: '移动…' }).click()
  const move = page.getByRole('dialog')
  await expect(move.getByRole('tree', { name: '新路径' }).getByRole('treeitem', { name: 'inbox', selected: true })).toBeVisible()
  await expect(move.getByRole('textbox', { name: '名称' })).toHaveValue('c-picture.png')
})

test('selected files start one session with the selected paths', async ({ page, pb }) => {
  const { url } = await library(pb)
  const calls: { command: string; args: { flags: Record<string, string[]> } }[] = []
  await page.route('**/api/call', async (route) => {
    const body = route.request().postDataJSON() as { call: { command?: string; args: { flags: Record<string, string[]> } }; pass?: string }
    if (!body.call.command?.startsWith('session ')) return route.continue()
    calls.push({ command: body.call.command, args: body.call.args })
    const data = { options: [{ id: 'test-client', label: 'Test client', available: true }], preferred: 'test-client' }
    const reply = { tone: 'good', text: 'Handed off', result: { outcome: 'done', text: 'Handed off', data, problems: [] } }
    // An action the page runs is answered as a stream of lines, its reply the last.
    if (body.pass) await route.fulfill({ contentType: 'application/x-ndjson', body: JSON.stringify({ reply: { status: 200, json: reply } }) + '\n' })
    else await route.fulfill({ json: reply })
  })
  await page.goto(`${url}#view=files&view.dir=inbox`)
  const main = page.getByRole('main')
  await main.getByRole('row', { name: /a-report\.pdf/ }).click()
  await main.getByRole('row', { name: /b-notes\.md/ }).click({ modifiers: ['Meta'] })
  await main.getByRole('row', { name: /b-notes\.md/ }).click({ button: 'right' })
  await page.getByText(/Start new session with 2 items|用选中的 2 个条目新建会话/).click()
  const dialog = page.getByRole('dialog', { name: /Start new session|新建会话/ })
  await expect(dialog.getByRole('button', { name: /^(Client|客户端)$/ })).toHaveText('Test client')
  await dialog.getByRole('button', { name: /Start session|开始会话/ }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Handed off' })).toBeVisible()
  const starts = calls.filter((call) => call.command === 'session new')
  expect(starts).toHaveLength(1)
  expect(starts[0]?.args.flags.paths).toEqual(['inbox/a-report.pdf', 'inbox/b-notes.md'])
  expect(starts[0]?.args.flags.request).toHaveLength(1)
})

test('missing external work leaves the file open; optional clients install on this machine', async ({ page, pb }) => {
  const { url, lib } = await library(pb)
  pb.run(['--library', lib, '--as', 'designer', 'put', '-', '--to', 'art.md', '--generated', '--origin-ref', JSON.stringify({ namespace: 'drawing/job', id: 'missing-job' })], { input: '# Art' })
  await page.goto(`${url}#view=files`)
  await page.getByRole('main').getByRole('row', { name: /art\.md/ }).click()
  const detail = page.getByRole('complementary')
  await detail.getByRole('button', { name: '恢复会话', exact: true }).first().click()
  await expect(page.getByRole('status').filter({ hasText: '无法打开会话' })).toBeVisible()
  await detail.getByRole('button', { name: '选择打开方式' }).first().click()
  await page.getByRole('menuitem', { name: '在新会话中重建…' }).click()
  const dialog = page.getByRole('dialog', { name: '在新会话中重建' })
  await expect(dialog.getByRole('heading')).toHaveText('在新会话中重建')
  await dialog.getByRole('button', { name: '关闭' }).click()
  await expect(detail.getByRole('heading', { name: 'art.md' })).toBeVisible()

  await page.goto(`${url}#view=settings`)
  const cursor = page.getByRole('listitem').filter({ hasText: 'Cursor CLI' })
  await cursor.getByRole('button', { name: '安装' }).click()
  await expect(cursor.getByRole('button', { name: '安装' })).toHaveCount(0)
  const installed = JSON.parse(pb.run(['plugin', 'list', '--json']).stdout)
  expect(installed.data.plugins.map((row: { name: string }) => row.name)).toEqual(expect.arrayContaining(['cursor', 'claude-code-opener', 'codex-opener']))
})

test('Markdown an agent wrote is drawn without a style sheet of its own, also none inside a picture: its rules could choose what to load by the addresses of its links', async ({ page, pb }) => {
  const lib = join(tempDir(), 'lib')
  write(lib, 'notes/styled.md', '# Styled\n\nSee [the data](data.csv).\n\n<style>a{color:red}</style>\n\n<svg width="10" height="10"><style>a{color:red}</style></svg>\n')
  pb.run(['init', lib])
  pb.run(['--library', lib, '--as', 'claude-code', 'put', 'notes/styled.md', '--generated'])
  await page.goto(`${(await pb.view(lib)).url}#view=files&view.dir=notes&view.preview=notes/styled.md`)
  const doc = page.locator('article.md')
  await expect(doc.getByRole('heading', { name: 'Styled' })).toBeVisible()
  await expect(doc.locator('svg')).toHaveCount(1)
  await expect(doc.locator('style')).toHaveCount(0)
})
