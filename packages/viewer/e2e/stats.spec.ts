// The page 统计 for a month of use by three agents and the owner: four charts, read from the keyboard,
// every series' value in the tip; the period changes what is counted and the address keeps it. That the
// page says what `ledger stats` says is packages/cli/test/stats-and-export.test.ts's.
import { join } from 'node:path'
import { writeHistory } from './month.ts'
import { expect, tempDir, test } from './support.ts'

test('the statistics page: a chart read from the keyboard, and the period chosen, kept in the address', async ({ page, pb }) => {
  const lib = join(tempDir(), 'lib')
  pb.run(['init', lib])
  for (const [grant, agent] of [['claude', 'claude-code'], ['codex', 'codex'], ['gemini', 'gemini']]) pb.run(['--library', lib, 'grant', 'create', grant as string, '--agent', agent as string])
  writeHistory(lib, { days: 29, sessions: 2.2, seed: 11 })
  const { url } = await pb.view(lib)
  await page.goto(`${url}#view=ledger.stats`)
  const main = page.getByRole('main')
  await expect(main.locator('.chart')).toHaveCount(4)

  // A chart read from the keyboard: the last day, each series with its unit, and the total of a stack.
  const plot = main.getByRole('group', { name: /^近 30 天新增/ })
  await plot.focus()
  await page.keyboard.press('End')
  const tip = main.getByRole('status').filter({ hasText: '合计' }).first()
  await expect(tip).toBeVisible()
  expect(await main.locator('.chart-tip-head').first().innerText()).toMatch(/^\d+月\d+日$/)
  await expect(tip).toContainText(/导入\s*\d+ 个/)

  // The period: 7 days and all change what is counted, and the address keeps it.
  const period = main.getByRole('radiogroup', { name: '时间' })
  const first = main.locator('figcaption').first()
  await period.getByRole('radio', { name: '7 天' }).click()
  await expect(first).toHaveText(/^近 7 天/)
  expect(page.url()).toContain('view.period=7d')
  await period.getByRole('radio', { name: '全部' }).click()
  await expect(first).toHaveText(/以来/)
  await page.reload()
  await expect(first).toHaveText(/以来/)
})
