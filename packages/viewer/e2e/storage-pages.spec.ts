// What the library says since it stands on storage, as the page shows it: long lists come a page at a
// time with the page in the address; a directory with nothing registered in it is one row whose answers
// are the row's; registering all of one and reading every thing's content are named passes that say
// first what they will read, show how far they are with a way to stop, and then say what they did.
// What the row of such a directory and a thing's panel say is packages/kernel/test/viewer.test.ts's and
// packages/plugin-ledger/test/ui.test.ts's; the facets, packages/kernel/test/facets.test.ts's.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, frames, fromMenu, tempDir, test, write } from './support.ts'

test('a long folder comes 50 at a time: next and previous, the page in the address, the keyboard', async ({ page, pb }) => {
  const lib = join(tempDir(), 'lib')
  for (let i = 1; i <= 120; i++) write(lib, `many/n${String(i).padStart(3, '0')}.md`, `${i}\n`)
  pb.run(['init', lib, '--bare'])
  const { url } = await pb.view(lib)
  await page.goto(`${url}#view=files&view.dir=many`)
  const main = page.getByRole('main')
  const pager = main.getByRole('navigation', { name: '分页' })
  const prev = pager.getByRole('button', { name: '上一页' })
  const next = pager.getByRole('button', { name: '下一页' })
  await expect(pager).toContainText('1–50，共 120 项')
  await expect(main.getByRole('row', { name: /n050\.md/ })).toBeVisible()
  await expect(main.getByRole('row', { name: /n051\.md/ })).toHaveCount(0)
  await expect(prev).toHaveAttribute('aria-disabled', 'true')

  await next.click()
  await expect(pager).toContainText('51–100，共 120 项')
  await expect(main.getByRole('row', { name: /n051\.md/ })).toBeVisible()
  expect(decodeURIComponent(new URL(page.url()).hash)).toContain('view.after=n050.md')
  // The page is in the address: a reload opens the same one.
  await page.reload()
  await expect(pager).toContainText('51–100，共 120 项')

  // Tab reaches the turns; Enter and Space press them, ← and → turn the page while the keyboard is there.
  await next.focus()
  await page.keyboard.press('Enter')
  await expect(pager).toContainText('101–120，共 120 项')
  await expect(next).toBeFocused()
  await expect(next).toHaveAttribute('aria-disabled', 'true')
  await page.keyboard.press('ArrowLeft')
  await expect(pager).toContainText('51–100，共 120 项')
  await page.keyboard.press('Shift+Tab')
  await expect(prev).toBeFocused()
  await page.keyboard.press('Space')
  await expect(pager).toContainText('1–50，共 120 项')
  // The browser's back steps through the pages.
  await page.goBack()
  await expect(pager).toContainText('51–100，共 120 项')
})

test('registering all of a directory nobody registered says first how many, then what it did; reading every thing says how many, shows how far it is with a way to stop, then what it did', async ({ page, pb }) => {
  // More files than a look reads within its budget, and enough that reading them all takes seconds.
  const lib = join(tempDir(), 'lib')
  for (let d = 0; d < 10; d++) mkdirSync(join(lib, `big/d${d}`), { recursive: true })
  for (let i = 0; i < 20000; i++) writeFileSync(join(lib, `big/d${Math.floor(i / 2000)}/f${i}.txt`), `${i}\n`)
  pb.run(['init', lib])
  const { url } = await pb.view(lib)
  // The page's clock, so the time a notice usually shows passes at once.
  await page.clock.install()
  await page.goto(`${url}#view=files`)
  const main = page.getByRole('main')
  const notices = page.getByRole('status')
  const dialog = page.getByRole('dialog')

  // The directory is one row, nothing registered in it; its first answer is the row's button, the others in its menu.
  const big = main.getByRole('row', { name: /^big\// })
  await expect(big.getByRole('button', { name: '登记为条目' })).toBeVisible()
  // Registering all of it: what a look within its budget found, at least that many, then what it did.
  await fromMenu(big, '登记目录内的文件')
  await expect(dialog).toContainText(/big\/.*\d+/)
  await dialog.getByRole('button', { name: '登记目录内的文件' }).click()
  await expect(notices).toContainText('20000')
  await expect(big.getByRole('button', { name: '登记为条目' })).toHaveCount(0)

  // Reading every registered thing's content: how many first, how far it is, and a stop that keeps what was read.
  await page.goto(`${url}#view=ledger.status`)
  await main.getByRole('button', { name: '深度检查' }).click()
  await expect(dialog).toContainText('20000')
  await dialog.getByRole('button', { name: '深度检查' }).click()
  const bar = notices.getByRole('progressbar', { name: '进度' })
  await expect(bar).toBeVisible()
  await expect(bar).toHaveAttribute('aria-valuemax', '20000')
  await expect(notices).toContainText(/\d+ \/ 20000/)
  await notices.getByRole('button', { name: '停止' }).click()
  await expect(notices.getByRole('button', { name: '正在停止…' })).toBeDisabled()
  await expect(bar).toHaveCount(0)
  await expect(notices).toContainText(/\d+ \/ 20000/)
  // What it did stays past the time a notice usually shows, until it is closed; nothing holds the
  // notices meanwhile, as the pointer or the keyboard on them would.
  await page.mouse.move(1, 1)
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await page.clock.runFor(5_000)
  await frames(page)
  await expect(notices).toContainText(/\d+ \/ 20000/)
})
