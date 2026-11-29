// C9 and C10 in the UI: the library of the whole story, every plugin installed, seen and worked from
// the page. Every plugin's page is in the navigation; the deploy page lists the seven sites in the
// content with their addresses and its switch publishes one, which an agent then sees in check; a site's panel gathers
// the ledger's provenance, the version timeline and the deploy section; the sync and search pages
// render; the activity is exported as a file.
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, navTitles, openShared, tempDir, test, write, type Cli } from './support.ts'

const SITES: Record<string, string> = {
  coffee: '手冲咖啡：豆子、水温和研磨度',
  hiking: '登山路线：从山脚到山顶的三条路',
  books: '旧书交换：每月第一个周六',
  pets: '宠物医院：疫苗和体检',
  cycling: '城市骑行：周末的骑行路线',
  recipes: '家常菜谱：红烧肉和番茄炒蛋',
  photo: '摄影入门：光圈与快门',
  plants: '盆栽养护：浇水和光照',
  music: '古典音乐：巴赫入门',
  camping: '露营装备：帐篷和睡袋',
}

/** The story up to the owner's switches, through the command line: ten sites, three published, three archived, one versioned and changed, synced. */
function storyLibrary(pb: Cli): { lib: string; www: string } {
  const root = tempDir('pb-e2e-story-')
  const lib = join(root, 'lib')
  const www = join(root, 'www')
  const syncTarget = join(root, 'sync-target')
  mkdirSync(syncTarget)
  pb.run(['init', lib])
  for (const name of ['version', 'deploy', 'sync', 'search']) pb.run(['plugin', 'enable', name, '--library', lib])
  pb.run(['deploy', 'target', 'set', '--kind', 'folder', '--to', www, '--library', lib])
  pb.run(['sync', 'target', 'set', '--kind', 'folder', '--to', syncTarget, '--library', lib])
  pb.run(['search', 'embedding', 'set', '--kind', 'hash', '--library', lib])
  const agent = (as: string, args: string[]) => pb.run(['--library', lib, '--as', as, '--session', `${as}-1`, ...args], { cwd: root })
  agent('claude-code', ['start', '做十个小网站'])
  for (const [name, text] of Object.entries(SITES)) {
    write(root, `made/${name}/index.html`, `<!doctype html><title>${text}</title><h1>${text}</h1>\n`)
    agent('claude-code', ['put', join(root, 'made', name), '--to', `sites/${name}`, '--generated'])
    agent('claude-code', ['say', 'deployable', `sites/${name}`])
  }
  // The coffee site's panel shows its versions.
  agent('claude-code', ['say', 'versioned', 'sites/coffee'])
  for (const name of ['coffee', 'hiking', 'books']) pb.run(['--library', lib, 'deploy', 'publish', `sites/${name}`])
  for (const name of ['plants', 'music', 'camping']) pb.run(['--library', lib, 'archive', `sites/${name}`])
  agent('codex', ['start', '把手冲咖啡那个网站的配色改一下'])
  write(root, 'codex/coffee/index.html', `<!doctype html><h1>${SITES.coffee}，换了深色配色</h1>\n`)
  agent('codex', ['put', join(root, 'codex/coffee'), '--to', 'sites/coffee', '--generated'])
  pb.run(['--library', lib, 'sync', 'now'])
  return { lib, www }
}

const served = (www: string) => (existsSync(www) ? readdirSync(www).filter((n) => !n.startsWith('.') && n !== 'index.json').sort() : [])

test('the whole story in the UI: every plugin’s page, the deploy switch, a site’s panel, sync and search', async ({ page, pb }) => {
  const { lib, www } = storyLibrary(pb)
  expect(served(www)).toEqual(['sites-books', 'sites-coffee', 'sites-hiking'])
  const { url } = await pb.view(lib)
  await page.goto(url)
  const nav = page.getByRole('navigation', { name: '导航' })
  const main = page.getByRole('main')
  const panel = page.getByRole('complementary', { name: '详情' })

  // Every plugin's page is in the navigation: the home page, the plugins' in configuration order, then the kernel's.
  expect(await navTitles(page)).toEqual(['首页', '资料库', '活动', '文件', 'Agent', '版本管理', '部署', '设置'])

  // The deploy page: the seven sites in the content, the archived ones unpublished and so not there; an address for each one published.
  await nav.getByRole('button', { name: '部署' }).click()
  const sites = main.getByRole('listitem').filter({ has: page.getByRole('switch') })
  await expect(sites).toHaveCount(7)
  const state = (name: string) => sites.filter({ has: page.getByRole('switch', { name, exact: true }) })
  for (const name of ['coffee', 'hiking', 'books']) await expect(state(name)).toContainText(`sites-${name}`)
  // Offline is where a site rests until the owner turns it on: its row says no state.
  for (const name of ['pets', 'cycling', 'recipes', 'photo']) await expect(state(name)).not.toContainText(/sites-|待发布/)

  // Turn pets on from the page: the target gets it, and an agent's check reports the owner's operation.
  await state('pets').getByRole('switch').click()
  await expect(page.getByRole('status')).toContainText('已发布 sites/pets')
  await expect(state('pets')).toContainText('sites-pets')
  expect(served(www)).toEqual(['sites-books', 'sites-coffee', 'sites-hiking', 'sites-pets'])
  expect(readFileSync(join(www, 'sites-pets/index.html'), 'utf8')).toContain(SITES.pets)
  const check = pb.run(['--library', lib, '--as', 'claude-code', '--session', 'claude-code-2', 'check']).stdout
  expect(check).toMatch(/pneuma-base deploy publish sites\/pets/)
  await page.getByRole('status').getByRole('button', { name: '关闭' }).click()

  // A site's panel: the ledger's provenance, the version timeline and the deploy section together.
  await state('coffee').getByText('coffee', { exact: true }).click()
  await expect(panel.getByTestId('panel-title')).toHaveText('coffee')
  const provenance = panel.getByRole('region', { name: '溯源', exact: true })
  await expect(provenance).toContainText('生成')
  await expect(provenance).toContainText('做十个小网站')
  await expect(provenance.getByRole('region', { name: '历史副本' })).toBeVisible()
  const versions = panel.getByRole('region', { name: '版本', exact: true })
  await expect(versions).toContainText('版本 2')
  await expect(versions).toContainText('版本 1')
  // Online is how it should be: the section says its address and nothing of its state.
  const deploy = panel.getByRole('region', { name: '部署', exact: true })
  await expect(deploy).toContainText('sites-coffee')
  await expect(deploy).not.toContainText('在线')
  await panel.getByRole('button', { name: '关闭详情' }).click()

  // The sync and search pages render.
  await openShared(page, '设置', '同步')
  await expect(main.getByRole('heading', { name: '同步', exact: true })).toBeVisible()
  await expect(main).toContainText('sync-target')
  await expect(main.getByRole('button', { name: '立即同步' })).toBeVisible()
  await openShared(page, '设置', '搜索')
  await expect(main.getByRole('heading', { name: '搜索', exact: true })).toBeVisible()
  await expect(main).toContainText('hash')

  // Bundles on the files and archive pages: each site is one row.
  await nav.getByRole('button', { name: '文件' }).click()
  await main.getByRole('row', { name: /^sites/ }).dblclick()
  await expect(main.getByRole('row', { name: /coffee/ })).toContainText('1 项')
  await openShared(page, '文件', '已归档')
  await main.getByRole('row', { name: /^sites\// }).dblclick()
  await expect(main.getByRole('row')).toHaveCount(4) // the header and the three archived sites

  // The activity hands every record over as a file, the browser's download; the page asks for no path.
  await nav.getByRole('button', { name: '活动' }).click()
  await main.getByRole('button', { name: '导出', exact: true }).click()
  const download = page.waitForEvent('download')
  await page.getByRole('dialog', { name: '导出' }).getByRole('button', { name: '导出', exact: true }).click()
  const file = await download
  expect(file.suggestedFilename()).toMatch(/\.csv$/)
  expect(readFileSync(await file.path(), 'utf8')).toContain('sites/pets')
})
