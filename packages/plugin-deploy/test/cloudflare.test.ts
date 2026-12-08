// The Cloudflare kind through the real command line, against PneumaSpace on Cloudflare stood in for in
// memory (fake-cloudflare.ts): publishing, what is and is not uploaded, taking down and switching on
// again, the refusals made before any upload, a name someone else holds, the sign-in of each run, the
// pages, and that the account key never lands in the library or in an answer. Connecting is
// connect.test.ts; a publish that failed and archiving are the kit's (kit.test.ts).
import assert from 'node:assert/strict'
import { readdir, readFile, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Block, ViewResult } from '@pneuma-base/sdk'
import { sandbox, type Sandbox } from '@pneuma-base/sdk/testkit'
import { afterAll, beforeAll, describe, it } from 'vitest'
import type { BoardData } from '../src/views.js'
import { fakeCloudflare } from './fake-cloudflare.js'

const cli = fileURLToPath(new URL('../../cli/dist/bin.js', import.meta.url))

/** A site of `files` in the sandbox's working directory, ready to put in. */
async function site(sb: Sandbox, name: string, files: Record<string, string | Buffer>): Promise<string> {
  for (const [path, content] of Object.entries(files)) {
    await mkdir(join(sb.work, name, path, '..'), { recursive: true })
    await writeFile(join(sb.work, name, path), content)
  }
  return name
}

/** Every file under a directory, as text. */
async function everything(dir: string): Promise<string> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true })
  const texts = await Promise.all(entries.filter((e) => e.isFile()).map((e) => readFile(join(e.parentPath, e.name), 'utf8')))
  return texts.join('\n')
}

/** Every block of an answer, sections opened. */
const blocks = (r: ViewResult): Block[] => {
  const walk = (list: Block[]): Block[] => list.flatMap((b) => [b, ...(b.kind === 'section' ? walk(b.blocks) : [])])
  return r.outcome === 'shown' ? walk(r.blocks) : []
}

describe('the Cloudflare kind against a stand-in', () => {
  const fake = fakeCloudflare()
  let sb: Sandbox
  let origin = ''
  beforeAll(async () => {
    sb = await sandbox({ builtins: ['deploy'], cli })
    origin = await sb.serve(fake.handler)
  })
  afterAll(() => sb?.cleanup())
  const said: string[] = []
  const heard = <R extends { stdout: string; stderr: string }>(r: R) => (said.push(r.stdout, r.stderr), r)
  const agent = async (...args: string[]) => heard(await sb.agent('claude-code', 's1', [...args, '--json']))
  const owner = async (...args: string[]) => heard(await sb.owner([...args, '--json']))
  /** Runs `step` and returns how often it signed in; every sign-in is signed out by the end of its run. */
  const signIns = async (step: () => Promise<unknown>) => {
    const before = fake.state.logins
    await step()
    assert.equal(fake.state.logouts, fake.state.logins, 'a run left a session signed in')
    return fake.state.logins - before
  }
  const app = 'pbs-cf-sites-demo'
  const tickets = () => fake.app(app)?.tickets
  const live = () => fake.app(app)?.current
  let url = ''

  it('target set with a credentials file signs in once to check it and signs out; on: release 1 at the app’s address, each file served with its type, managed by pneuma-base for this library', async () => {
    // target set with a credentials file signs in once to check it and signs out
    {
      await writeFile(join(sb.work, 'credentials.json'), JSON.stringify({ origin, account: fake.account, key: fake.key, tenantId: fake.tenant }))
      const n = await signIns(async () => {
        const set = await owner('deploy', 'target', 'set', '--kind', 'cloudflare', '--credentials', join(sb.work, 'credentials.json'), '--prefix', 'pbs-cf')
        assert.equal(set.json.outcome, 'done', set.stdout)
        assert.equal(set.json.text, `已连接 ${new URL(origin).host}。`)
      })
      assert.equal(n, 1)
    }
    // publish: release 1 at the app’s address, each file served with its type, managed by pneuma-base for this library
    {
      const files = { 'index.html': '<h1>one</h1>\n', 'style.css': 'h1{color:red}', 'font.woff2': Buffer.from([0x77, 0x4f, 0x46, 0x32]), 'photo.jpg': Buffer.from([0xff, 0xd8, 0xff]) }
      assert.equal((await agent('put', await site(sb, 'v1', files), '--to', 'sites/demo', '--generated')).json.outcome, 'accepted')
      assert.equal((await agent('say', 'deployable', 'sites/demo')).json.outcome, 'heard')
      assert.equal((await agent('deploy', 'publish', 'sites/demo')).json.outcome, 'refused')
      const n = await signIns(async () => {
        const on = await owner('deploy', 'publish', 'sites/demo')
        assert.equal(on.json.outcome, 'done', on.stdout)
        url = on.json.data.url
      })
      assert.equal(n, 1, 'one sign-in for the whole command')
      assert.equal(url, `${origin}/apps/${app}/`)
      assert.deepEqual(await fake.browse(url), { status: 200, type: 'text/html; charset=utf-8', text: '<h1>one</h1>' })
      assert.equal((await fake.browse(`${url}font.woff2`)).type, 'font/woff2')
      assert.equal((await fake.browse(`${url}photo.jpg`)).type, 'image/jpeg')
      assert.equal((await fake.browse(`${url}style.css`)).type, 'text/css; charset=utf-8')
      const viewer = await sb.viewer()
      const library = (await viewer.state()).library?.id
      await viewer.stop()
      assert.deepEqual(fake.app(app)?.manager, { name: 'pneuma-base', url: `https://pneuma-base.invalid/library/${library}` })
      assert.deepEqual([live(), tickets()], [1, 1])
    }
  })

  it('releases and uploads: unchanged content uploads nothing, through sync or the switch; changed content makes release 2 with one upload; off removes the app and never purges it, and on again resumes it with no upload; content put back to what an earlier release had comes back as a new release with no upload', async () => {
    // unchanged content uploads nothing, through sync or the switch
    {
      assert.equal((await owner('deploy', 'sync')).json.data.changed, 0)
      assert.equal((await owner('deploy', 'publish', 'sites/demo')).json.outcome, 'done')
      assert.deepEqual([live(), tickets(), fake.app(app)?.releases.length], [1, 1, 1])
    }
    // changed content makes release 2 with one upload
    {
      assert.equal((await agent('put', await site(sb, 'v2', { 'index.html': '<h1>two</h1>\n' }), '--to', 'sites/demo', '--generated')).json.outcome, 'accepted')
      assert.equal((await fake.browse(url)).text, '<h1>two</h1>')
      assert.deepEqual([live(), tickets()], [2, 2])
    }
    // unpublish removes the app and never purges it; publish again resumes it with no upload
    {
      assert.equal((await owner('deploy', 'unpublish', 'sites/demo')).json.outcome, 'done')
      assert.equal(fake.app(app)?.status, 'removed')
      assert.equal((await fake.browse(url)).status, 409)
      assert.equal((await owner('deploy', 'list')).json.data[0].status, 'unpublished')
      assert.equal((await owner('deploy', 'publish', 'sites/demo')).json.outcome, 'done')
      assert.equal((await fake.browse(url)).text, '<h1>two</h1>')
      assert.deepEqual([fake.app(app)?.status, live(), tickets()], ['registered', 2, 2])
    }
    // content put back to what an earlier release had comes back as a new release with no upload
    {
      assert.equal((await agent('put', await site(sb, 'v1b', { 'index.html': '<h1>one</h1>\n', 'style.css': 'h1{color:red}', 'font.woff2': Buffer.from([0x77, 0x4f, 0x46, 0x32]), 'photo.jpg': Buffer.from([0xff, 0xd8, 0xff]) }), '--to', 'sites/demo', '--generated')).json.outcome, 'accepted')
      assert.equal((await fake.browse(url)).text, '<h1>one</h1>')
      assert.deepEqual([live(), tickets()], [3, 2])
    }
  })

  it('refused before anything is sent: more than 256 files or more than the space takes in one package, with the number and the limit; a name another manager or another space holds, in any state, its details never read', async () => {
    // more than 256 files or more than the space's package limit (4 MiB when it says none) is refused before anything is sent, with the number and the limit; a space that takes more says so at sign-in
    {
      const many = Object.fromEntries(Array.from({ length: 257 }, (_, i) => [`p${i}.html`, `<p>${i}</p>`]))
      assert.equal((await agent('put', await site(sb, 'many', { 'index.html': '<h1>many</h1>', ...many }), '--to', 'sites/many', '--generated')).json.outcome, 'accepted')
      await agent('say', 'deployable', 'sites/many')
      const tooMany = await owner('deploy', 'publish', 'sites/many')
      assert.equal(tooMany.json.reason, 'publish-failed', tooMany.stdout)
      assert.match(tooMany.json.text, /258[^\n]*256/)
      assert.equal(fake.app('pbs-cf-sites-many'), undefined)
      assert.equal((await agent('put', await site(sb, 'big', { 'index.html': '<h1>big</h1>', 'video.mp4': Buffer.alloc(3.5 * 1024 * 1024, 1) }), '--to', 'sites/big', '--generated')).json.outcome, 'accepted')
      await agent('say', 'deployable', 'sites/big')
      const tooBig = await owner('deploy', 'publish', 'sites/big')
      assert.match(tooBig.json.text, /4\.67 MiB[^\n]*4 MiB/, tooBig.stdout)
      assert.equal(fake.app('pbs-cf-sites-big'), undefined)
      fake.state.packageBytes = 3 * 1024 * 1024
      const tooBigHere = await owner('deploy', 'publish', 'sites/big')
      assert.match(tooBigHere.json.text, /4\.67 MiB[^\n]*3 MiB/, tooBigHere.stdout)
      fake.state.packageBytes = 8 * 1024 * 1024
      const taken = await owner('deploy', 'publish', 'sites/big')
      assert.equal(taken.json.outcome, 'done', taken.stdout)
      assert.notEqual(fake.app('pbs-cf-sites-big')?.current, null)
      // a space whose storage is one total and full says so, and that its storage can be raised
      fake.state.spaceRoom = 1024 * 1024
      assert.equal((await agent('put', await site(sb, 'bigger', { 'index.html': '<h1>bigger</h1>', 'video.mp4': Buffer.alloc(3.5 * 1024 * 1024, 2) }), '--to', 'sites/big', '--generated')).json.outcome, 'accepted')
      const full = await owner('deploy', 'publish', 'sites/big')
      assert.match(full.json.text, /存储已用完[^\n]*租户与配额/, full.stdout)
      fake.state.spaceRoom = null
      fake.state.packageBytes = null
      await owner('deploy', 'unpublish', 'sites/many')
      await owner('deploy', 'unpublish', 'sites/big')
    }
    // a name another manager or another space holds is refused in any state, and its details are never read
    {
      const theirs = fake.seed('pbs-cf-sites-shared', { manager: { name: 'another-deployer', url: 'https://deployer.example.com/' } })
      fake.seed('pbs-cf-sites-elsewhere', { manager: null, tenant: 't_other' })
      for (const path of ['sites/shared', 'sites/elsewhere']) {
        await agent('put', await site(sb, path.slice(6), { 'index.html': '<h1>mine</h1>' }), '--to', path, '--generated')
        await agent('say', 'deployable', path)
      }
      const shared = await owner('deploy', 'publish', 'sites/shared')
      assert.match(shared.json.text, /pbs-cf-sites-shared[^\n]*another-deployer/, shared.stdout)
      theirs.status = 'removed'
      assert.match((await owner('deploy', 'publish', 'sites/shared')).json.text, /another-deployer/)
      assert.equal((await owner('deploy', 'unpublish', 'sites/shared')).json.outcome, 'done')
      assert.equal(theirs.status, 'removed')
      assert.equal((await owner('deploy', 'publish', 'sites/elsewhere')).json.reason, 'publish-failed')
      assert.equal(fake.app('pbs-cf-sites-elsewhere')?.tenant, 't_other')
      assert.equal(fake.state.detailsRead.get('pbs-cf-sites-shared'), undefined)
      const item = await (await sb.viewer()).item('sites/shared', { plugin: 'deploy' })
      assert.ok(blocks(item).some((b) => b.kind === 'text' && b.tone === 'bad' && b.text.includes('another-deployer')))
      await owner('deploy', 'unpublish', 'sites/elsewhere')
    }
  })

  it('the pages: no framed preview, who can see the site, the published release, a board card without a preview; the upload allowance unsaid while most of it is left', async () => {
    const viewer = await sb.viewer()
    const page = await viewer.view('deploy.sites')
    assert.equal(page.outcome === 'shown' && page.refresh, 60)
    assert.deepEqual(page.outcome === 'shown' && page.problems, [])
    const item = await viewer.item('sites/demo', { plugin: 'deploy' })
    assert.deepEqual(item.outcome === 'shown' && item.problems, [])
    assert.equal(blocks(item).some((b) => b.kind === 'embed'), false)
    assert.ok(blocks(item).some((b) => b.kind === 'text' && b.text === `仅登录 ${new URL(origin).host} 的账户可以访问。`))
    const fields = blocks(item).flatMap((b) => (b.kind === 'fields' ? b.fields : []))
    assert.equal(fields.find((f) => f.label === '地址')?.value.href, url)
    // Two of 200 tickets used: release 1 and release 2.
    assert.equal(fields.find((f) => f.label === '上传配额'), undefined)
    const releases = blocks(item).find((b) => b.kind === 'section' && b.title === '发布历史')
    const timeline = releases?.kind === 'section' ? releases.blocks.find((b) => b.kind === 'timeline') : undefined
    assert.deepEqual(timeline?.kind === 'timeline' && timeline.entries.filter((e) => e.tag?.text === '当前').map((e) => e.title.text), ['版本 3'])
    const board = blocks(await viewer.view('deploy.board')).find((b) => b.kind === 'custom')
    assert.ok(board?.kind === 'custom')
    const data = board.data as BoardData
    assert.match(data.visible ?? '', /账户可以访问/)
    assert.deepEqual(data.cards.map((c) => [c.path, c.url, c.release]), [['sites/demo', url, 3]])
    await viewer.stop()
  })

  it('every run signed out, and the key is in no answer and no file of the library', async () => {
    assert.equal(fake.state.logouts, fake.state.logins)
    assert.ok(!said.join('\n').includes(fake.key))
    assert.ok(!(await everything(sb.library)).includes(fake.key))
  })
})
