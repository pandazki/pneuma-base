// The detail panel and the address, on the library of packages/cli/test/relay.test.ts: a basis link in
// the panel leads up the chain and 返回 comes back; several things open at once as tabs; the open view,
// folder, panel and tabs are in the address, so a reload or a pasted address opens them again; the
// browser's back and forward step through them.
import { expect, test } from './support.ts'

test('the panel and the address: up the basis chain and back, tabs, a reload and a pasted address, a folder chosen in the tree, back and forward', async ({ page, relayUrl: url }) => {
  await page.goto(`${url}#view=ledger.items`)
  const main = page.getByRole('main')
  // Rows stand under their folder and name the thing alone.
  const row = (name: string) => main.getByRole('row', { name: new RegExp(`^${name.replaceAll('.', '\\.')}\\b`) })
  const panel = page.getByRole('complementary', { name: '详情' })
  const title = panel.getByTestId('panel-title')
  const tabs = panel.getByRole('tablist', { name: '详情' }).getByRole('tab')
  const hash = () => new URLSearchParams(new URL(page.url()).hash.slice(1))

  // Each source in the basis opens its own panel; 返回 goes back down.
  await row('integration-notes.md').click()
  await expect(title).toHaveText('integration-notes.md')
  const basis = panel.getByRole('region', { name: '溯源', exact: true }).getByRole('region', { name: /^依据/ })
  await basis.getByRole('button', { name: /payments\/recommendation\.md/ }).click()
  await expect(title).toHaveText('recommendation.md')
  await basis.getByRole('button', { name: /payments\/comparison\.md/ }).click()
  await expect(title).toHaveText('comparison.md')
  await expect(row('comparison.md')).toHaveAttribute('aria-selected', 'true')
  await basis.getByRole('button', { name: /payments\/sources\/stripe-pricing\.html/ }).click()
  await expect(title).toHaveText('stripe-pricing.html')
  await panel.getByRole('button', { name: '返回' }).click()
  await expect(title).toHaveText('comparison.md')
  await expect(tabs).toHaveCount(1)
  expect(hash().get('panel.path')).toBe('payments/comparison.md')

  // A middle click opens a second tab in front (⌘-click adds to the selection, as among files); the address names both and which one is in front.
  await row('recommendation.md').click({ button: 'middle' })
  await expect(title).toHaveText('recommendation.md')
  await expect(tabs).toHaveCount(2)
  await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true')
  expect(hash().get('panel2.path')).toBe('payments/recommendation.md')
  expect(hash().get('tab')).toBe('2')

  // A reload opens the same two, the same one in front; so does the address pasted into another tab.
  await page.reload()
  await expect(title).toHaveText('recommendation.md')
  await expect(tabs).toHaveCount(2)
  await expect(tabs.nth(0)).toHaveText('comparison.md')
  const pasted = await page.context().newPage()
  await pasted.goto(page.url())
  await expect(pasted.getByRole('main').getByRole('heading', { level: 1, name: '资料库' })).toBeVisible()
  await expect(pasted.getByRole('complementary', { name: '详情' }).getByTestId('panel-title')).toHaveText('recommendation.md')
  await pasted.close()

  // The keyboard moves between tabs; Escape closes the front one and the other comes to the front; back brings it again.
  await tabs.nth(1).focus()
  await page.keyboard.press('ArrowLeft')
  await expect(title).toHaveText('comparison.md')
  expect(hash().get('tab')).toBe('1')
  await page.keyboard.press('Escape')
  await expect(tabs).toHaveCount(1)
  await expect(title).toHaveText('recommendation.md')
  expect(hash().get('panel.path')).toBe('payments/recommendation.md')
  await page.goBack()
  await expect(tabs).toHaveCount(2)

  // A tab's own close button, then the panel's.
  await panel.getByRole('button', { name: '关闭 recommendation.md' }).click()
  await expect(tabs).toHaveCount(1)
  await panel.getByRole('button', { name: '关闭详情' }).click()
  await expect(panel).toHaveCount(0)
  expect(hash().has('panel')).toBe(false)

  // Choosing a folder in the tree opens it and shows what is in it; the address keeps it through a reload.
  const tree = main.getByRole('tree', { name: '文件夹' })
  const folder = (value: string) => tree.locator(`[role=treeitem][data-value="${value}"]`)
  await folder('payments').locator('.tree-row').first().click()
  await expect(folder('payments')).toHaveAttribute('aria-expanded', 'true')
  const sources = folder('payments/sources')
  await sources.locator('.tree-row').first().click()
  await expect(sources).toHaveAttribute('aria-selected', 'true')
  await expect(main.getByRole('row')).toHaveCount(5)
  expect(hash().get('view.dir')).toBe('payments/sources')
  await page.reload()
  await expect(main.getByRole('row')).toHaveCount(5)

  // Another page, then back to the folder and forward again.
  await page.getByRole('navigation', { name: '导航' }).getByRole('button', { name: '活动' }).click()
  await expect(main.getByRole('heading', { level: 1, name: '活动' })).toBeVisible()
  await page.goBack()
  await expect(main.getByRole('row')).toHaveCount(5)
  await page.goForward()
  await expect(main.getByRole('heading', { level: 1, name: '活动' })).toBeVisible()
})
