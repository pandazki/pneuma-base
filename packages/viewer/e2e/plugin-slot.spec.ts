// How each kind of block draws and works, on the test plugin pager's two pages: its pages appear once it
// is installed and go when it is removed; a block the kernel replaced, because no one knows its kind,
// renders as what it says; an action's notice turns into its answer in place; a link cell, an outside
// page in a sandboxed frame, a timeline entry's action and an input that validates. A plugin that throws
// in its view is the kernel's (packages/kernel/test/viewer.test.ts) and the server's
// (packages/viewer/test/server.test.ts).
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { cutTexts, expect, navTitles, tempDir, test, write } from './support.ts'

// The sample table's moment reads 11:11 here: the digit whose proportional and tabular widths differ most.
test.use({ timezoneId: 'UTC' })

const LONG_URL = 'http://127.0.0.1:18080/apps/a-rather-long-application-name-for-the-demo-site/index.html'

/** A site on this machine for the embed: one page whose script writes a line. */
async function site(): Promise<{ url: string; close(): Promise<void> }> {
  const server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end('<!doctype html><meta charset="utf-8"><h1>站点首页</h1><p id="ran"></p><script>document.getElementById("ran").textContent = "脚本运行了"</script>')
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return { url: `http://127.0.0.1:${port}/`, close: () => new Promise((resolve) => server.close(() => resolve())) }
}

test('a plugin’s pages appear when installed, draw each kind of block, and go when removed', async ({ page, pb }) => {
  const local = await site()
  try {
    const lib = join(tempDir(), 'lib')
    pb.run(['init', lib, '--bare'], { testPlugins: true })
    write(lib, 'pager.md', 'pager 预览的内容')
    const { url } = await pb.view(lib, { testPlugins: true, env: { PAGER_EMBED: local.url } })
    // The page's clock, so its next look at the library comes at once.
    await page.clock.install({ time: new Date('2026-11-25T12:00:00.000Z') })
    await page.goto(url)
    await expect(page.getByRole('heading', { level: 1, name: '首页' })).toBeVisible()
    expect(await navTitles(page)).toEqual(['首页', '文件', 'Agent', '设置'])

    // Installed from outside the UI: the pages show up by themselves, after the home page and before the kernel's other pages.
    pb.run(['plugin', 'enable', 'pager', '--library', lib], { testPlugins: true })
    await page.clock.runFor(2_000)
    const nav = page.getByRole('navigation', { name: '导航' })
    await expect(nav.getByRole('button', { name: '块的样例' })).toBeVisible()
    expect(await navTitles(page)).toEqual(['首页', '块的样例', '新的块', '文件', 'Agent', '设置'])

    await nav.getByRole('button', { name: '块的样例' }).click()
    const main = page.getByRole('main')
    await expect(main.getByRole('heading', { level: 1, name: '块的样例' })).toBeVisible()
    await expect(main.getByText('这是一段说明文字。')).toBeVisible() // text
    const section = main.getByRole('region', { name: '一节' }) // section
    await expect(section).toContainText('节下的说明')
    await expect(section.getByRole('row', { name: /表的第一行/ })).toContainText('好') // table with a tag
    await expect(section.getByRole('row', { name: /表的第一行/ })).toContainText('49 分钟前') // a moment, near ones in words, never cut short
    expect(await cutTexts(section.getByRole('table'))).toEqual([])
    await expect(section.getByText('字段的值')).toBeVisible() // fields
    await expect(main.getByText('列表的一项')).toBeVisible() // list
    await expect(main.getByText('一项的说明')).toBeVisible()
    // A list row that is a setting: its switch names the action in a tooltip, its whole text is behind an ⓘ,
    // Enter turns it through the action's path, and it then stands as the page says.
    const setting = main.getByRole('switch', { name: '一个开关' })
    await expect(setting).toHaveAttribute('aria-checked', 'true')
    await expect(setting).toHaveAttribute('data-tip', '关上')
    await expect(main.getByRole('img', { name: '一个开关：拨它就打个招呼。' })).toBeVisible()
    await setting.focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('status')).toContainText('pong')
    await expect(setting).toHaveAttribute('aria-checked', 'true')
    await expect(main.getByText('时间线的一条')).toBeVisible() // timeline
    await expect(main.locator('time[datetime="2026-11-25T01:00:00.000Z"]')).toBeVisible()
    await expect(main.getByRole('figure', { name: '预览' })).toContainText('pager 预览的内容') // preview
    await expect(main.getByText('空状态的标题')).toBeVisible() // empty
    // A kind no one knows, caught by the kernel: said where the block was, and in the page's alert naming the plugin.
    await expect(main.getByText(/blocks\[7\].*sparkle/)).toHaveCount(2)
    await expect(main.getByRole('alert')).toContainText(/pager.*blocks\[7\]/)

    // Actions: the notice appears at once and turns into its answer in place.
    let release = () => {}
    const answered = new Promise<void>((resolve) => (release = resolve))
    await page.route('**/api/call', async (route) => {
      await answered
      await route.continue()
    })
    await main.getByRole('button', { name: '再打个招呼' }).click()
    const asked = page.getByRole('status').getByRole('listitem').filter({ hasText: '再打个招呼' })
    await expect(asked).toHaveCount(1)
    await expect(asked).not.toContainText('pong')
    await asked.evaluate((el) => el.setAttribute('data-seen', 'before'))
    release()
    // The same element, now with the answer.
    await expect(page.getByRole('status').locator('[data-seen="before"]')).toContainText('pong')
    await page.unroute('**/api/call')

    // A row's link opens the kernel's item panel.
    await section.getByRole('row', { name: /表的第一行/ }).click()
    const panel = page.getByRole('complementary', { name: '详情' })
    await expect(panel.getByTestId('panel-title')).toHaveText('pager.md')
    await panel.getByRole('button', { name: '关闭详情' }).click()

    // The newer kinds. A link cell opens in a new tab, is cut in the middle when narrow, and copies; another address stays text.
    await nav.getByRole('button', { name: '新的块' }).click()
    await page.setViewportSize({ width: 760, height: 900 })
    const table = main.getByRole('region', { name: '站点' }).getByRole('table')
    const long = table.getByRole('link', { name: LONG_URL })
    await expect(long).toHaveAttribute('href', LONG_URL)
    await expect(long).toHaveAttribute('target', '_blank')
    await expect(long).toHaveAttribute('rel', 'noopener noreferrer')
    await expect(long).toHaveAttribute('title', LONG_URL)
    const cut = await long.innerText()
    expect(cut).toContain('…')
    expect(cut.startsWith('http://127.0.0.1:')).toBe(true)
    expect(cut.endsWith('index.html')).toBe(true)
    await page.setViewportSize({ width: 1440, height: 900 })
    await expect(long).toHaveText(LONG_URL)
    const other = table.getByRole('row', { name: /不是网址/ })
    await expect(other).toContainText('javascript:alert(1)')
    await expect(other.getByRole('link')).toHaveCount(0)
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
    await table.getByRole('row', { name: /短地址/ }).getByRole('button', { name: '复制' }).click()
    await expect(table.getByRole('row', { name: /短地址/ }).getByRole('button', { name: '已复制' })).toBeVisible()
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('https://example.com/')

    // An embed shows an outside page in a sandboxed frame, with a way to open it in a new tab.
    const embed = page.getByRole('figure', { name: '站点预览' })
    await expect(embed.locator('iframe')).toHaveAttribute('sandbox', /allow-scripts/)
    await expect(embed.locator('iframe')).toHaveAttribute('referrerpolicy', 'no-referrer')
    const inside = page.frameLocator('iframe[title="站点预览"]')
    await expect(inside.getByRole('heading', { name: '站点首页' })).toBeVisible()
    await expect(inside.getByText('脚本运行了')).toBeVisible()
    await expect(embed.getByRole('link', { name: '在新标签页中打开' })).toHaveAttribute('href', local.url)
    await expect(embed.getByRole('link', { name: '在新标签页中打开' })).toHaveAttribute('rel', 'noopener noreferrer')

    // A timeline entry's button runs its action after its question.
    await main.getByRole('listitem').filter({ hasText: '第 1 版' }).getByRole('button', { name: '放回这一版' }).click()
    const restore = page.getByRole('dialog', { name: '放回这一版' })
    await expect(restore).toContainText('把线上换回第 1 版？')
    await restore.getByRole('button', { name: '放回这一版' }).click()
    await expect(page.getByRole('status')).toContainText('已放回第 1 版')
    await expect(main.getByRole('listitem').filter({ hasText: '第 2 版' }).getByRole('button')).toHaveCount(0)

    // An input's pattern keeps a bad value from being sent, and its hint says what fits.
    await main.getByRole('button', { name: '设前缀' }).click()
    const prefix = page.getByRole('dialog', { name: '设前缀' })
    const field = prefix.getByRole('textbox', { name: '前缀' })
    const submit = prefix.getByRole('button', { name: '设前缀' })
    await expect(field).toHaveAccessibleDescription('小写字母开头，最多 12 个小写字母或数字')
    await field.fill('Shop Front')
    await expect(field).toHaveAttribute('aria-invalid', 'true')
    await expect(submit).toBeDisabled()
    await field.press('Enter')
    await expect(prefix).toBeVisible()
    await field.fill('shop1')
    await expect(field).not.toHaveAttribute('aria-invalid', 'true')
    await submit.click()
    await expect(page.getByRole('status')).toContainText('前缀是 shop1')

    // Switched off on the settings page: the pages are gone.
    await nav.getByRole('button', { name: '设置' }).click()
    await page.getByRole('region', { name: '插件' }).getByRole('switch', { name: 'pager' }).click()
    await expect(nav.getByRole('button', { name: '块的样例' })).toHaveCount(0)
    expect(await navTitles(page)).toEqual(['首页', '文件', 'Agent', '设置'])
  } finally {
    await local.close()
  }
})
