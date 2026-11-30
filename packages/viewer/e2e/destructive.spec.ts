// Purging the archive asks first, in the menu it is chosen from: the entry turns into the confirmation
// and the question unfolds under it. Escape takes the question back and nothing changes; chosen again,
// the archive is emptied. In the app it asks the same way, not by the system's sheet. That a server
// started in an agent session refuses it is packages/viewer/test/server.test.ts's; that the purge is
// recorded, packages/plugin-ledger/test/owner-face.test.ts's.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, fromMenu, openShared, tempDir, test } from './support.ts'

test('purging the archive asks first, in its menu; taken back, nothing changes; confirmed, it is emptied, in the page and in the app', async ({ page, pb }) => {
  const lib = join(tempDir(), 'lib')
  pb.run(['init', lib])
  for (const name of ['old', 'older']) pb.run(['--library', lib, '--as', 'claude-code', 'put', '-', '--to', `drafts/${name}.md`, '--generated'], { input: `${name}\n` })
  pb.run(['--library', lib, '--as', 'claude-code', 'archive', 'drafts/old.md'])
  const { url } = await pb.view(lib)
  await page.goto(url)
  const main = page.getByRole('main')
  const menu = page.getByRole('menu')
  const archived = main.getByRole('row', { name: /^drafts\// })
  // Emptying the archive is rare and destructive: it is in the page head's menu, never one click.
  const head = main.locator('.page-tools')
  const more = head.getByRole('button', { name: '更多' })
  const purge = () => fromMenu(head, '清空归档')
  const confirm = menu.getByRole('menuitem', { name: '确认清空归档' })
  await openShared(page, '文件', '已归档')
  await expect(archived).toBeVisible()

  // The first choice asks: the entry is the confirmation, the question under it.
  await purge()
  await expect(confirm).toBeVisible()
  await expect(menu).toContainText('已归档的条目将全部删除')
  // Escape takes the question back and keeps the menu; a second closes it, the focus back on its button.
  await page.keyboard.press('Escape')
  await expect(menu.getByRole('menuitem', { name: '清空归档', exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  await expect(more).toBeFocused()
  expect(readFileSync(join(lib, '_archive/drafts/old.md'), 'utf8')).toBe('old\n')

  // Chosen again: emptied, with no dialog.
  await purge()
  await confirm.click()
  await expect(archived).toHaveCount(0)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(existsSync(join(lib, '_archive'))).toBe(false)

  // In the app the menu asks the same way: no question goes to the system's sheet.
  pb.run(['--library', lib, '--as', 'claude-code', 'archive', 'drafts/older.md'])
  await page.addInitScript(() => {
    const sent: unknown[] = []
    ;(window as unknown as { sent: unknown[] }).sent = sent
    ;(window as unknown as { webkit: unknown }).webkit = { messageHandlers: { shell: { postMessage: (m: unknown) => sent.push(m) } } }
  })
  await page.goto(`${url}&shell=mac`)
  await openShared(page, '文件', '已归档')
  await expect(archived).toBeVisible()
  await purge()
  await confirm.click()
  await expect(archived).toHaveCount(0)
  expect(await page.evaluate(() => (window as unknown as { sent: { type: string }[] }).sent.filter((m) => m.type === 'confirm'))).toEqual([])
  expect(existsSync(join(lib, '_archive'))).toBe(false)
})
