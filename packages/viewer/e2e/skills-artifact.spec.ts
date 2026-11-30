import { execFileSync } from 'node:child_process'
import { readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { expect, tempDir, test, write } from './support.ts'

test('an archived deck opens in manifest order, with its shared styling, image and original-session action', async ({ pb, page }) => {
  const lib = join(tempDir(), 'library')
  pb.run(['init', lib, '--bare'])
  pb.run(['plugin', 'enable', 'ledger', '--library', lib])
  pb.run(['plugin', 'enable', 'pneuma-skills', '--library', lib])
  const work = tempDir()
  const item = 'design.pneuma-skills'
  const files = ['manifest.json', 'theme.css', 'assets/mark.svg', 'slides/b.html', 'slides/a.html']
  write(work, 'work.json', JSON.stringify({ version: 1, sessionKey: 'a'.repeat(64), title: 'Design review', mode: 'slide', project: 'Studio', backend: 'codex', files }))
  write(work, 'content/manifest.json', JSON.stringify({ slides: [{ file: 'slides/b.html', title: 'Cover' }, { file: 'slides/a.html', title: 'Details' }] }))
  write(work, 'content/theme.css', 'body{background-color:rgb(25,43,69);color:white} h1{font:64px/1.2 system-ui} .slide{padding:48px}')
  write(work, 'content/assets/mark.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><circle cx="12" cy="12" r="12" fill="orange"/></svg>')
  write(work, 'content/slides/b.html', '<div class="slide"><img src="assets/mark.svg"><h1>Design review</h1></div>')
  write(work, 'content/slides/a.html', '<h1>Continue with the next iteration</h1>')
  pb.run(['put', work, '--to', item, '--generated', '--library', lib])
  rmSync(work, { recursive: true })
  const { url } = await pb.view(lib)
  await page.goto(url + '#view=files')
  await page.getByText(item, { exact: true }).first().dblclick()
  await expect(page.getByRole('heading', { name: 'Design review' }).first()).toBeVisible()
  const cover = page.frameLocator('iframe[title="Cover"]')
  await expect(cover.locator('h1')).toHaveText('Design review')
  await expect(cover.locator('body')).toHaveCSS('background-color', 'rgb(25, 43, 69)')
  await expect.poll(() => cover.locator('img').evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(24)
  const frame = page.frames().find(f => f.url().includes('/work-preview/'))
  expect(frame).toBeDefined()
  const seen = await frame!.evaluate(() => ({ url: location.href, referrer: document.referrer, origin: window.origin }))
  expect(seen.referrer).toBe('')
  expect(seen.origin).toBe('null')
  expect(seen.url).not.toContain(new URL(url).searchParams.get('token')!)
  await page.getByRole('button', { name: '下一页' }).click()
  await expect(page.frameLocator('iframe[title="Details"]').locator('h1')).toHaveText('Continue with the next iteration')
  await expect(page.getByRole('button', { name: '在 Pneuma Skills 中继续' }).first()).toBeVisible()
})

test('the saved web site runs its scripts and navigates to a second saved page', async ({ page, pb }) => {
  const lib = join(tempDir(), 'library')
  pb.run(['init', lib, '--bare'])
  pb.run(['plugin', 'enable', 'pneuma-skills', '--library', lib])
  const source = tempDir()
  const item = 'site.pneuma-skills'
  const files = ['summer/index.html', 'summer/team.html', 'summer/assets/site.js', '_shared/site.css']
  write(source, 'work.json', JSON.stringify({ version: 1, sessionKey: 'b'.repeat(64), title: 'Studio', mode: 'kami', contentSet: 'summer', contentRoot: 'summer', files }))
  write(source, 'content/summer/index.html', '<!doctype html><link rel="stylesheet" href="../_shared/site.css"><button>Menu</button><nav hidden><a href="team.html">People</a></nav><script type="module" src="assets/site.js"></script>')
  write(source, 'content/_shared/site.css', 'button{color:rgb(12,62,52)}')
  write(source, 'content/summer/assets/site.js', 'document.querySelector("button").onclick = () => { document.querySelector("nav").hidden = false }')
  write(source, 'content/summer/team.html', '<!doctype html><h1>Our team</h1>')
  pb.run(['put', source, '--to', item, '--generated', '--library', lib])
  rmSync(source, { recursive: true })
  const { url } = await pb.view(lib)
  await page.goto(url + '#view=pneuma-skills.work&view.path=' + item)
  const frame = page.frameLocator('iframe').first()
  await expect(frame.getByRole('button')).toHaveCSS('color', 'rgb(12, 62, 52)')
  await frame.getByRole('button').click()
  await frame.getByRole('link', { name: 'People' }).click()
  await expect(frame.getByRole('heading', { name: 'Our team' })).toBeVisible()
})

test('a document opens its declared entry and relative image, and a large bundle downloads its complete originals', async ({ page, pb }) => {
  const lib = join(tempDir(), 'library')
  pb.run(['init', lib, '--bare'])
  pb.run(['plugin', 'enable', 'pneuma-skills', '--library', lib])
  const source = tempDir()
  const item = 'spec.pneuma-skills'
  write(source, 'content/docs/spec.md', '# Specification\n\n![Drawing](../assets/mark.svg)')
  write(source, 'content/assets/mark.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12"/>')
  const archive = join(source, 'originals.tar')
  execFileSync('tar', ['-cf', archive, '-C', join(source, 'content'), '.'])
  write(source, 'work.json', JSON.stringify({ version: 1, sessionKey: 'c'.repeat(64), title: 'Specification', mode: 'doc', entryFile: 'docs/spec.md',
    files: ['assets/mark.svg', 'docs/spec.md'], archive: { file: 'originals.tar', files: 2 } }))
  pb.run(['put', source, '--to', item, '--generated', '--library', lib])
  const { url } = await pb.view(lib)
  await page.goto(url + '#view=pneuma-skills.work&view.path=' + item)
  const rendered = page.locator('main article.md')
  await expect(rendered.getByRole('heading')).toHaveText('Specification')
  await expect.poll(() => rendered.getByRole('img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(12)
  const download = page.waitForEvent('download')
  await page.getByRole('link', { name: item + '/originals.tar' }).click()
  const fetched = await download
  expect(fetched.suggestedFilename()).toBe('originals.tar')
  expect(readFileSync((await fetched.path())!)).toEqual(readFileSync(archive))
})
