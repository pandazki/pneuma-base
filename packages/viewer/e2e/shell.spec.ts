// The shell around the views, by keyboard and as this browser keeps it: the command palette and the
// arrow keys in a table; both colour schemes without a reload, the settings page's choice of one,
// and the sidebar's width, kept by the browser.
import { join } from 'node:path'
import { expect, tempDir, test, write } from './support.ts'

test('by keyboard: ⌘K goes to a page or finds an item by its text; in a table the arrows move, one row in the Tab order, Enter opens and Escape closes', async ({ page, relayUrl: url }) => {
  await page.goto(url)
  await expect(page.getByRole('heading', { level: 1, name: '首页' })).toBeVisible()
  const palette = page.getByRole('dialog', { name: '命令面板' })
  const panel = page.getByRole('complementary', { name: '详情' })

  // ⌘K: the pages to go to, walked with the arrows.
  await page.keyboard.press('ControlOrMeta+k')
  const pages = palette.getByRole('group', { name: '前往' })
  await expect(pages.getByRole('option')).toHaveText(['首页', '资料库', '状态', '历史副本', '活动', '统计', '场景', '文件', '已归档', 'Agent', '设置', 'Pneuma Skills'].map((t) => new RegExp(`^${t}`)))
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowDown')
  await expect(pages.getByRole('option', { name: /^活动/ })).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Enter')
  await expect(palette).toHaveCount(0)
  await expect(page.getByRole('heading', { level: 1, name: '活动' })).toBeVisible()

  // Text finds in the library, grouped by the scene it came from; nothing found offers nothing; Escape leaves the panel open.
  await page.keyboard.press('ControlOrMeta+k')
  await palette.getByRole('combobox').fill('Lemon Squeezy')
  const hit = palette.getByRole('group', { name: /^场景 sess-a/ }).getByRole('option', { name: /payments\/sources\/lemonsqueezy-pricing\.html/ })
  await hit.click()
  await expect(palette).toHaveCount(0)
  await expect(panel.getByTestId('panel-title')).toHaveText('lemonsqueezy-pricing.html')
  await page.keyboard.press('ControlOrMeta+k')
  await palette.getByRole('combobox').fill('没有这样的字')
  await expect(palette.getByRole('option')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(palette).toHaveCount(0)
  await expect(panel).toBeVisible()

  // A table: the header, the two folders' headings and the seven items; one row in the Tab order.
  await page.goto(`${url}#view=ledger.items`)
  const rows = page.getByRole('main').getByRole('table').getByRole('row')
  await expect(rows).toHaveCount(10)
  const body = rows.filter({ has: page.locator('td') })
  await expect(body.and(page.locator('[tabindex="0"]'))).toHaveCount(1)
  await body.nth(0).focus()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await expect(body.nth(2)).toBeFocused()
  await expect(body.and(page.locator('[tabindex="0"]'))).toHaveCount(1)
  await page.keyboard.press('End')
  await expect(body.nth(6)).toBeFocused()
  await page.keyboard.press('ArrowUp')
  await expect(body.nth(5)).toBeFocused()
  await page.keyboard.press('Home')
  await expect(body.nth(0)).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(panel.getByTestId('panel-title')).toHaveText('recommendation.md')
  await expect(body.nth(1)).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Escape')
  await expect(panel).toHaveCount(0)
})

test('what this browser keeps: both colour schemes without a reload, 浅色, 深色 or 跟随系统 chosen at once, and the sidebar’s width', async ({ page, pb }) => {
  const lib = join(tempDir(), 'lib')
  pb.run(['init', lib, '--bare'])
  write(lib, 'notes.md', '# 笔记\n')
  const { url } = await pb.view(lib)
  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto(`${url}#view=settings&panel=item&panel.path=notes.md`)
  await expect(page.getByRole('complementary', { name: '详情' }).getByTestId('panel-title')).toHaveText('notes.md')
  await page.evaluate(() => ((window as unknown as { kept: number }).kept = 1))
  const colours = () =>
    page.evaluate(() => {
      const of = (sel: string) => getComputedStyle(document.querySelector(sel) as Element).backgroundColor
      return { ground: of('body'), main: of('main'), detail: of('#detail-body'), ink: getComputedStyle(document.body).color }
    })
  // Only the body: right after a reload the page's regions are not there yet.
  const ground = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor)
  const LIGHT = 'rgb(248, 248, 248)'
  const DARK = 'rgb(14, 14, 16)'

  // The system's scheme, followed without a reload.
  const light = await colours()
  expect(light.ground).toBe(LIGHT)
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect.poll(colours).toEqual({ ground: DARK, main: 'rgb(20, 20, 22)', detail: 'rgb(27, 27, 30)', ink: 'rgba(255, 255, 255, 0.9)' })
  await page.emulateMedia({ colorScheme: 'light' })
  await expect.poll(colours).toEqual(light)
  expect(await page.evaluate(() => (window as unknown as { kept?: number }).kept)).toBe(1)

  // The choice on the settings page applies at once and is kept across a reload.
  const choice = page.getByRole('region', { name: '当前浏览器' }).getByRole('radiogroup', { name: '外观' })
  await expect(choice.getByRole('radio', { name: '跟随系统' })).toHaveAttribute('aria-checked', 'true')
  await choice.getByRole('radio', { name: '深色' }).click()
  await expect.poll(ground).toBe(DARK)
  await page.reload()
  await expect(choice.getByRole('radio', { name: '深色' })).toHaveAttribute('aria-checked', 'true')
  await expect.poll(ground).toBe(DARK)
  await choice.getByRole('radio', { name: '跟随系统' }).click()
  await expect.poll(ground).toBe(LIGHT)
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect.poll(ground).toBe(DARK)
  await choice.getByRole('radio', { name: '浅色' }).click()
  await expect.poll(ground).toBe(LIGHT)
  await page.reload()
  await expect.poll(ground).toBe(LIGHT)

  // The sidebar's width, from the keyboard, is kept across a reload; folded to a rail, the pages stay in it by icon.
  const handle = page.getByRole('separator', { name: '侧边栏宽度' })
  const width = Number(await handle.getAttribute('aria-valuenow'))
  await handle.focus()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await expect(handle).toHaveAttribute('aria-valuenow', String(width + 32))
  await page.reload()
  await expect(handle).toHaveAttribute('aria-valuenow', String(width + 32))
  await page.getByRole('button', { name: '收起侧边栏' }).click()
  await expect(handle).toHaveCount(0)
  await page.getByRole('navigation', { name: '导航' }).getByRole('button', { name: '文件', exact: true }).click()
  await expect(page.getByRole('main').getByRole('heading', { level: 1, name: '文件' })).toBeVisible()
  await page.getByRole('button', { name: '展开侧边栏' }).click()
  await expect(handle).toHaveAttribute('aria-valuenow', String(width + 32))
})
