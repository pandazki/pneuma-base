// Storage providers on this machine (ARCHITECTURE.md「存储」; PROVIDERS.md):
// the one the installation carries is there with no step; installing one from a repository's releases
// is refused, leaving nothing installed, when its checksum is wrong, its contract version does not fit,
// the owner has not accepted the trust statement, or the download breaks off; init chooses the provider
// by the address's form and records it on this machine. Releases come from a stand-in host on this
// machine. Installs that run the whole contract suite are in storage-providers.slow.test.ts; the
// settings page's storage section is packages/kernel/test/viewer.test.ts's.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { tempDir } from './helpers.js'
import { CORE, manifestFor, providerScript, releaseHost, runCli, sha256, type ReleaseHost } from './storage-host.js'

let host: ReleaseHost
beforeAll(async () => {
  host = await releaseHost()
})
afterAll(() => host.close())

/** A machine of its own: a temporary HOME, its $PNEUMA_BASE_HOME inside, releases from the stand-in host. */
function machine() {
  const home = tempDir('pb-storage-')
  const pbHome = join(home, '.pneuma-base')
  const run = (args: string[], env: Record<string, string> = {}) => runCli(home, args, { PNEUMA_BASE_RELEASE_HOST: host.url, ...env })
  /** Nothing of a provider is left on this machine: no entry, no executable, no download in progress. */
  const installedNothing = (name: string) => !existsSync(join(pbHome, 'storage/providers', name)) && (existsSync(join(pbHome, 'storage/tmp')) ? readdirSync(join(pbHome, 'storage/tmp')) : []).length === 0
  return { home, pbHome, run, installedNothing }
}

const coreSha = () => sha256(readFileSync(CORE))

describe('storage list', () => {
  it('shows the provider this installation carries, with no step taken: the local folder, its program and checksum; and the official providers not installed, each with the command that installs it; is the owner’s, as are storage install and init', async () => {
    const m = machine()
    const r = await m.run(['storage', 'list'])
    expect(r.code, r.stderr).toBe(0)
    expect(r.stdout).toMatch(/^local-folder \S+ · 内置 · 官方 · 地址：path · 契约 1$/m)
    expect(r.stdout).toContain(`程序：${CORE}`)
    expect(r.stdout).toContain(`校验和：sha256:${coreSha()}`)
    const data = (await m.run(['storage', 'list', '--json'])).json().data
    expect(data.providers).toEqual([expect.objectContaining({ name: 'local-folder', addresses: ['path'], contract: 1, executable: CORE, sha256: coreSha(), origin: { kind: 'built-in' }, official: true })])
    expect(data.official).toEqual([])

    const list = join(m.home, 'official.json')
    writeFileSync(
      list,
      JSON.stringify({
        format: 1,
        providers: [
          { name: 'local-folder', summary: '本机文件夹', addresses: ['path'], repository: 'example/pneuma-base', version: null, builtIn: true, sha256: {} },
          { name: 'cloud-folder', summary: '云上的文件夹', addresses: ['cloud'], repository: 'example/cloud-folder', version: 'v2.0.0', builtIn: false, sha256: {} },
        ],
      }),
    )
    const official = await m.run(['storage', 'list'], { PNEUMA_BASE_OFFICIAL_PROVIDERS: list })
    expect(official.stdout).toContain('官方（未安装）：')
    expect(official.stdout).toContain('cloud-folder v2.0.0 · 地址：cloud · pneuma-base storage install example/cloud-folder')

    // The owner’s, as are storage install and init: each is refused in an agent’s session; install is not one an agent may ask for, and init makes nothing.
    const agent = { CLAUDE_CODE_SESSION_ID: 'agent-session' }
    const listed = await m.run(['storage', 'list'], agent)
    expect(listed.code).toBe(2)
    expect(listed.stdout).toContain('拒绝（agent-session）')
    const install = await m.run(['storage', 'install', 'acme/alpha-folder'], agent)
    expect(install.stdout).toContain('拒绝（agent-session）')
    expect(install.stdout).not.toContain('pneuma-base ask')
    const init = await m.run(['init', join(m.home, 'lib')], agent)
    expect(init.stdout).toContain('拒绝（agent-session）')
    expect(existsSync(join(m.home, 'lib'))).toBe(false)
  })
})

describe('storage install', () => {
  /** A release of a provider answering `form://` addresses, published on the stand-in host. */
  function publish(repository: string, o: { name: string; version: string; form?: string; contract?: number; manifestContract?: number; sha?: string; cut?: boolean }) {
    const form = o.form ?? o.name.replace(/-.*/, '')
    const bytes = providerScript({ name: o.name, form, log: join(tempDir('pb-log-'), 'log'), ...(o.contract === undefined ? {} : { contract: o.contract }) })
    const manifest = manifestFor({ name: o.name, version: o.version, form, asset: o.name, bytes, ...(o.manifestContract === undefined ? {} : { contract: o.manifestContract }), ...(o.sha === undefined ? {} : { sha: o.sha }) })
    host.publish({ repository, manifest, assets: { [o.name]: o.cut ? { cut: Buffer.concat([bytes, Buffer.alloc(256 * 1024)]) } : bytes }, latest: true })
    return { sha: sha256(bytes) }
  }

  it('refuses, leaving nothing installed: a third-party provider whose trust statement the owner has not accepted, saying what a provider is and naming the repository, version and checksum; a checksum that is not the release’s any more; an executable whose bytes do not match it; another contract version, in its manifest before taking its executable or in what its program describes; a download that breaks off; a repository with no such release', async () => {
    const m = machine()
    const unaccepted = publish('acme/alpha-folder', { name: 'alpha-folder', version: 'v1.0.0' })
    const offered = await m.run(['storage', 'install', 'acme/alpha-folder'])
    expect(offered.code).toBe(2)
    expect(offered.stdout).toContain('拒绝（not-confirmed）')
    expect(offered.stdout).toContain('存储提供者是以当前用户身份运行的程序，可访问资料库中的全部内容。')
    expect(offered.stdout).toContain(`将安装 acme/alpha-folder 的 v1.0.0，校验和 sha256:${unaccepted.sha}。`)
    expect(offered.stdout).toContain(`pneuma-base storage install acme/alpha-folder@v1.0.0 --checksum ${unaccepted.sha}`)
    const offer = (await m.run(['storage', 'install', 'acme/alpha-folder', '--json'])).json().offer
    expect(offer.call).toEqual({ face: 'owner', command: 'storage install', args: { positional: ['acme/alpha-folder@v1.0.0'], flags: { checksum: [unaccepted.sha] } } })
    expect(offer.confirm).toContain(`sha256:${unaccepted.sha}`)
    expect(m.installedNothing('alpha-folder')).toBe(true)
    expect(host.asked).not.toContain('/acme/alpha-folder/releases/download/v1.0.0/alpha-folder')

    publish('acme/beta-folder', { name: 'beta-folder', version: 'v1.0.0' })
    expect((await m.run(['storage', 'install', 'acme/beta-folder@v1.0.0', '--checksum', '0'.repeat(64)])).stdout).toContain('拒绝（checksum-changed）')
    expect(m.installedNothing('beta-folder'), 'beta-folder').toBe(true)

    const wrong = 'f'.repeat(64)
    publish('acme/gamma-folder', { name: 'gamma-folder', version: 'v1.0.0', sha: wrong })
    const mismatch = await m.run(['storage', 'install', 'acme/gamma-folder@v1.0.0', '--checksum', wrong])
    expect(mismatch.code).toBe(2)
    expect(mismatch.stdout).toContain('拒绝（checksum）')
    expect(mismatch.stdout).toContain(`sha256:${wrong}`)
    expect(m.installedNothing('gamma-folder'), 'gamma-folder').toBe(true)

    publish('acme/delta-folder', { name: 'delta-folder', version: 'v3.0.0', manifestContract: 2 })
    const newer = await m.run(['storage', 'install', 'acme/delta-folder'])
    expect(newer.stdout).toContain('拒绝（contract-version）')
    expect(newer.stdout).toMatch(/delta-folder.*第 2 版.*第 1 版/)
    expect(host.asked).not.toContain('/acme/delta-folder/releases/download/v3.0.0/delta-folder')
    expect(m.installedNothing('delta-folder'), 'delta-folder').toBe(true)
    const { sha } = publish('acme/eta-folder', { name: 'eta-folder', version: 'v1.0.0', contract: 2 })
    expect((await m.run(['storage', 'install', 'acme/eta-folder', '--checksum', sha])).stdout).toContain('拒绝（contract-version）')
    expect(m.installedNothing('eta-folder'), 'eta-folder').toBe(true)

    publish('acme/zeta-folder', { name: 'zeta-folder', version: 'v1.0.0', cut: true })
    const manifest = (await (await fetch(`${host.url}/acme/zeta-folder/releases/download/v1.0.0/pneuma-base-provider.json`)).json()) as { executables: Record<string, { sha256: string }> }
    const cut = await m.run(['storage', 'install', 'acme/zeta-folder@v1.0.0', '--checksum', Object.values(manifest.executables)[0]?.sha256 as string])
    expect(cut.code).toBe(2)
    expect(cut.stdout).toContain('拒绝（unreachable）')
    expect(m.installedNothing('zeta-folder'), 'zeta-folder').toBe(true)

    const none = await m.run(['storage', 'install', 'acme/nothing-here'])
    expect(none.stdout).toContain('拒绝（no-release）')
    expect(none.stdout).toContain('acme/nothing-here')

    expect((await m.run(['storage', 'list', '--json'])).json().data.providers.map((p: { name: string }) => p.name)).toEqual(['local-folder'])
  })
})

describe('init <地址>', () => {
  it('takes a path as the local folder, recorded on this machine as the provider the library uses, which storage list names; refuses an address no provider here answers, naming its form, and a provider named that does not answer the address', async () => {
    const m = machine()
    const lib = join(m.home, 'lib')
    const r = await m.run(['init', lib, '--bare', '--json'])
    expect(r.json().data).toEqual({ root: lib, provider: 'local-folder' })
    const records = readdirSync(join(m.pbHome, 'storage/libraries')).map((f) => JSON.parse(readFileSync(join(m.pbHome, 'storage/libraries', f), 'utf8')))
    expect(records).toEqual([{ address: lib, provider: 'local-folder' }])
    expect((await m.run(['storage', 'list', '--library', lib])).stdout).toMatch(/^local-folder .* · 此资料库使用中$/m)
    expect((await m.run(['storage', 'list', '--library', lib, '--json'])).json().data.library).toEqual({ address: lib, provider: 'local-folder' })

    const cloud = await m.run(['init', 'cloud://bucket/lib', '--bare'])
    expect(cloud.code).toBe(2)
    expect(cloud.stdout).toMatch(/拒绝（no-provider）：.*cloud/)
    expect(readdirSync(join(m.pbHome, 'storage/libraries'))).toHaveLength(1)
    expect((await m.run(['init', join(m.home, 'other'), '--provider', 'cloud-folder'])).stdout).toContain('拒绝（no-such-provider）')
  })

  it('refuses the home folder, / and a folder that holds this machine’s state directory, saying which, and writes nothing there', async () => {
    const m = machine()
    expect((await m.run(['init', m.home, '--bare', '--json'])).json()).toMatchObject({ outcome: 'refused', reason: 'home-folder' })
    expect((await m.run(['init', '/', '--bare', '--json'])).json()).toMatchObject({ outcome: 'refused', reason: 'root-folder' })
    const holder = tempDir('pb-holder-')
    expect((await m.run(['init', holder, '--bare', '--json'], { PNEUMA_BASE_HOME: join(holder, 'state') })).json()).toMatchObject({ outcome: 'refused', reason: 'holds-machine-state' })
    expect([existsSync(join(m.home, 'PNEUMA-BASE.md')), existsSync(join(holder, 'PNEUMA-BASE.md')), existsSync(join(m.pbHome, 'storage/libraries'))]).toEqual([false, false, false])
  })
})
