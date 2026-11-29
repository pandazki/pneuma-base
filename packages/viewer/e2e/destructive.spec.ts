// C6: purging the archive asks first; cancelling, by the button or Escape, changes nothing; confirmed,
// the archive is emptied. The dialog keeps the keyboard inside it while open; in the app the question is
// the system's sheet instead. That a server started in an agent session refuses it is
// packages/viewer/test/server.test.ts's; that the purge is recorded, packages/plugin-ledger/test/owner-face.test.ts's.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, fromMenu, openShared, tempDir, test } from './support.ts'

test('purging the archive asks first, in the page’s dialog or the app’s sheet; cancelled, nothing changes; confirmed, it is emptied', async ({ page, pb }) => {
  const lib = join(tempDir(), 'lib')
  pb.run(['init', lib])
  for (const name of ['old', 'older']) pb.run(['--library', lib, '--as', 'claude-code', 'put', '-', '--to', `drafts/${name}.md`, '--generated'], { input: `${name}\n` })
  pb.run(['--library', lib, '--as', 'claude-code', 'archive', 'drafts/old.md'])
  const { url } = await pb.view(lib)
  await page.goto(url)
  const main = page.getByRole('main')
  const dialog = page.getByRole('dialog')
  const archived = main.getByRole('row', { name: /^drafts\// })
  // Emptying the archive is rare and destructive: it is in the page head's menu, never one click.
  const head = main.locator('.page-tools')
  const more = head.getByRole('button', { name: '更多' })
  const purge = () => fromMenu(head, '清空归档')
  await openShared(page, '文件', '已归档')
  await expect(archived).toBeVisible()

  // The dialog asks, starts on the safe choice, and Tab never leaves it.
  await purge()
  await expect(dialog.getByRole('button', { name: '清空归档' })).toBeVisible()
  await expect(dialog.getByRole('button', { name: '取消' })).toBeFocused()
  for (let i = 0; i < 5; i++) {
    await page.keyboard.press('Tab')
    expect(await dialog.evaluate((d) => d.contains(document.activeElement))).toBe(true)
  }

  // Escape cancels; so does the button. Nothing changed, and focus is back on the button.
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(more).toBeFocused()
  await purge()
  await dialog.getByRole('button', { name: '取消' }).click()
  await expect(dialog).toHaveCount(0)
  expect(readFileSync(join(lib, '_archive/drafts/old.md'), 'utf8')).toBe('old\n')

  // Confirmed: emptied.
  await purge()
  await dialog.getByRole('button', { name: '清空归档' }).click()
  await expect(archived).toHaveCount(0)
  expect(existsSync(join(lib, '_archive'))).toBe(false)

  // In the app the question is the system's sheet, not a dialog of the page.
  pb.run(['--library', lib, '--as', 'claude-code', 'archive', 'drafts/older.md'])
  await page.addInitScript(() => {
    const sent: unknown[] = []
    ;(window as unknown as { sent: unknown[] }).sent = sent
    ;(window as unknown as { webkit: unknown }).webkit = { messageHandlers: { shell: { postMessage: (m: unknown) => sent.push(m) } } }
  })
  await page.goto(`${url}&shell=mac`)
  const asked = () => page.evaluate(() => (window as unknown as { sent: { type: string }[] }).sent.filter((m) => m.type === 'confirm'))
  const answer = (id: number, ok: boolean) => page.evaluate(([id, ok]) => window.dispatchEvent(new CustomEvent('pneuma-shell', { detail: { confirmed: { id, ok } } })), [id, ok] as const)
  await openShared(page, '文件', '已归档')
  await expect(archived).toBeVisible()
  await purge()
  await expect.poll(asked).toMatchObject([{ type: 'confirm', id: 1, act: '清空归档', danger: true }])
  await expect(dialog).toHaveCount(0)
  await answer(1, false)
  await expect(archived).toBeVisible()
  expect(readFileSync(join(lib, '_archive/drafts/older.md'), 'utf8')).toBe('older\n')
  await purge()
  await expect.poll(async () => (await asked()).length).toBe(2)
  await answer(2, true)
  await expect(archived).toHaveCount(0)
  expect(existsSync(join(lib, '_archive'))).toBe(false)
})
