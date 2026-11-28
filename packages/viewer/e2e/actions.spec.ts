// How a region offers what can be done without a row of text buttons, by mouse and by keyboard alone:
// the item panel's head with its icons, their keys and its 「···」 menu, a note written where the history
// is, and a table row whose actions show on hover or focus.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { expect, relay, test } from './support.ts'

const THING = 'payments/comparison.md'

test('the panel head’s icons name their keys and its menu goes by keyboard; a note is written in place; an archived row shows its actions on hover or focus', async ({ page, pb }) => {
  const lib = relay(pb)
  const { url } = await pb.view(lib)
  await page.goto(`${url}#view=ledger.items&panel=item&panel.path=${encodeURIComponent(THING)}`)
  const panel = page.getByRole('complementary', { name: '详情' })
  await expect(panel.getByTestId('panel-title')).toHaveText('comparison.md')

  // The frequent ones are icons that name their keys; the rarer ones are not buttons of their own.
  await expect(panel.getByRole('button', { name: '归档', exact: true })).toHaveAttribute('aria-keyshortcuts', 'E')
  await expect(panel.getByRole('button', { name: '移动' })).toHaveAttribute('aria-keyshortcuts', 'M')
  await expect(panel.getByRole('button', { name: '添加决策' })).toHaveCount(0)

  // The menu opens from the keyboard, and Escape gives the focus back.
  const more = panel.getByRole('button', { name: '更多' }).first()
  await more.focus()
  await page.keyboard.press('Enter')
  const menu = page.getByRole('menu')
  await expect(menu.getByRole('menuitem', { name: '添加决策' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  await expect(more).toBeFocused()

  // Chosen from the menu, an action asks what it needs as a button would.
  await more.click()
  await menu.getByRole('menuitem', { name: '添加决策' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('说明').fill('先只接 Paddle')
  await dialog.getByRole('button', { name: '添加决策' }).click()
  const happened = panel.getByRole('region', { name: '历史记录' })
  await expect(happened.getByRole('listitem').filter({ hasText: '先只接 Paddle' })).toBeVisible()
  await expect(dialog).toHaveCount(0)

  // A note where the history is: Escape takes back what was typed; Enter records it in place, with no dialog, and the field empties.
  const note = happened.getByRole('textbox', { name: '添加备注' })
  await note.fill('还没想好')
  await page.keyboard.press('Escape')
  await expect(note).toHaveValue('')
  await note.fill('欧洲的税由 Paddle 处理')
  await expect(happened.getByRole('button', { name: '添加备注：提交' })).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(happened.getByRole('listitem').filter({ hasText: '欧洲的税由 Paddle 处理' })).toBeVisible()
  await expect(note).toHaveValue('')
  expect(pb.run(['--library', lib, 'inspect', THING]).stdout).toContain('欧洲的税由 Paddle 处理')
  expect(pb.run(['--library', lib, 'inspect', THING]).stdout).not.toContain('还没想好')

  // Its key works while the focus is in the panel: E archives the thing.
  await panel.getByTestId('panel-title').click()
  await page.keyboard.press('e')
  await expect.poll(() => existsSync(join(lib, '_archive', THING))).toBe(true)

  // In the archive, the row keeps its actions out of sight until it is hovered or has the focus.
  await page.goto(`${url}#view=archive&view.dir=_archive/payments`)
  const row = page.getByRole('main').getByRole('row', { name: /comparison\.md/ })
  const actions = row.locator('.row-actions')
  const restore = row.getByRole('button', { name: '取消归档' })
  await page.mouse.move(0, 0)
  await expect(actions).toHaveCSS('opacity', '0')
  await row.hover()
  await expect(actions).toHaveCSS('opacity', '1')
  await page.mouse.move(0, 0)
  await expect(actions).toHaveCSS('opacity', '0')
  await restore.focus()
  await expect(actions).toHaveCSS('opacity', '1')
  await page.keyboard.press('Enter')
  await expect.poll(() => existsSync(join(lib, THING))).toBe(true)
})
