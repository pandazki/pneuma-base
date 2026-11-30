// 部署 as the owner meets it, with no command line: a PneumaSpace connected with its key typed; one of
// the owner's own sites published, followed after its content is changed from outside, and unpublished;
// and the key then in no file of the library, no fact, no activity row and no page. PneumaSpace is the
// stand-in of packages/plugin-deploy/test/fake-cloudflare.ts, served from this process; the home is the
// test's own. Finding the PneumaSpace this machine installed is packages/plugin-deploy/test/connect.test.ts's.
// Nothing publishes an edit made outside by itself: the page finds it when it asks again (every 60
// seconds for this kind, on the page's clock) and offers 重试.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fakeCloudflare } from '../../plugin-deploy/test/fake-cloudflare.ts'
import { expect, frames, standIn, tempDir, test, write } from './support.ts'

test('the owner connects a PneumaSpace with its key, publishes a site, sees it follow an edit made outside, and unpublishes it; the key is then in no file of the library, no activity row and no page', async ({ page, pb }) => {
  const fake = fakeCloudflare()
  const control = await standIn(fake.handler)
  try {
    const lib = join(tempDir(), 'lib')
    const work = tempDir('pb-e2e-sites-')
    pb.run(['init', lib])
    pb.run(['plugin', 'enable', 'deploy', '--library', lib])
    write(work, 'shop/index.html', '<h1>小店</h1>')
    write(work, 'blog/index.html', '<h1>博客</h1>')
    for (const name of ['shop', 'blog']) pb.run(['--library', lib, 'put', name, '--to', `sites/${name}`, '--imported'], { cwd: work })
    const { url } = await pb.view(lib)
    await page.clock.install()
    await page.goto(url)
    const nav = page.getByRole('navigation', { name: '导航' })
    const main = page.getByRole('main')
    const dialog = page.getByRole('dialog')
    const status = page.getByRole('status')
    const pages: string[] = []

    // Nothing connected: connecting asks where and the key, which the field hides.
    await nav.getByRole('button', { name: '部署' }).click()
    const where = main.getByRole('region', { name: '部署目标' })
    await where.getByRole('button', { name: '连接…' }).click()
    await expect(dialog.getByRole('radio', { name: 'Cloudflare' })).toHaveAttribute('aria-checked', 'true')
    await dialog.getByLabel('地址').fill(control.url)
    await dialog.getByLabel('账户', { exact: true }).fill(fake.account)
    await expect(dialog.getByLabel('账户密钥')).toHaveAttribute('type', 'password')
    await dialog.getByLabel('账户密钥').fill(fake.key)
    await dialog.getByRole('button', { name: '连接', exact: true }).click()
    await expect(main.getByRole('listitem').filter({ hasText: new URL(control.url).host })).toBeVisible()
    // The field held it while the dialog was open; once the dialog is gone the page holds it nowhere.
    await expect(page.locator('[role=dialog]')).toHaveCount(0)
    pages.push(await page.content())
    for (const entry of ['部署', '活动', '首页', '设置']) {
      await nav.getByRole('button', { name: entry }).click()
      await frames(page)
      await expect(main.getByRole('heading', { level: 1 })).toBeVisible()
      pages.push(await page.content())
    }
    // Signed in once, to check the key; drawing pages with nothing published asks nothing.
    expect(fake.state.logins).toBe(1)

    // One of the owner's sites, chosen, is published in one act.
    await nav.getByRole('button', { name: '部署' }).click()
    await main.getByRole('button', { name: '发布条目' }).click()
    await dialog.getByRole('radio', { name: 'sites/shop' }).click()
    await dialog.getByRole('button', { name: '发布条目' }).click()
    const app = `${control.url}/apps/lib-sites-shop/`
    await expect(status).toContainText(app)
    const shop = main.getByRole('listitem').filter({ hasText: 'lib-sites-shop' })
    await expect(shop.getByRole('link')).toHaveAttribute('href', app)
    await expect(shop.getByRole('switch', { name: 'shop' })).toHaveAttribute('aria-checked', 'true')
    expect((await fake.browse(app)).text).toBe('<h1>小店</h1>')

    // Changed from outside: when the page asks again, the row is 待发布, and the old content is published until 重试.
    writeFileSync(join(lib, 'sites/shop/index.html'), '<h1>新的小店</h1>')
    await page.clock.runFor(61_000)
    await expect(shop.getByText('待发布')).toBeVisible()
    expect((await fake.browse(app)).text).toBe('<h1>小店</h1>')
    await main.getByRole('button', { name: '重试' }).click()
    await expect(shop.getByText('待发布')).toHaveCount(0)
    await expect(main.getByRole('button', { name: '重试' })).toHaveCount(0)
    expect((await fake.browse(app)).text).toBe('<h1>新的小店</h1>')

    // Unpublished from its switch.
    await shop.getByRole('switch', { name: 'shop' }).click()
    await expect(shop.getByRole('switch', { name: 'shop' })).toHaveAttribute('aria-checked', 'false')
    await expect.poll(async () => (await fake.browse(app)).status).toBe(409)

    // The key is in no file of the library, no activity row, and no page drawn while it was being used.
    pages.push(await page.content())
    const activity = pb.run(['--library', lib, 'show', 'ledger.activity', '--json']).stdout
    expect(activity).toContain('target set')
    // A write still under way has a temporary name that is gone by the time it is read; its fact is read under its own name.
    const files = readdirSync(lib, { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && !e.name.endsWith('.tmp'))
    expect(files.some((e) => e.parentPath.includes(join('.pneuma-base', 'deploy', 'facts')) || e.parentPath.includes(join('.pneuma-base', 'ledger')))).toBe(true)
    const texts: [string, string][] = [...files.map((e): [string, string] => [join(e.parentPath, e.name), readFileSync(join(e.parentPath, e.name), 'utf8')]), ['the activity', activity], ...pages.map((p, i): [string, string] => [`page ${i}`, p])]
    for (const [what, text] of texts) {
      expect(text.includes(fake.key), `${what}: ${text.slice(Math.max(0, text.indexOf(fake.key) - 300), text.indexOf(fake.key) + 80)}`).toBe(false)
    }
  } finally {
    await control.stop()
  }
})
