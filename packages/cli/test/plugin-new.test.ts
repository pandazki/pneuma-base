// `plugin new` writes a plugin project, or refuses before writing anything. The project's own
// build and tests run in scaffold.slow.test.ts.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { PNEUMA_BASE_VERSION } from '@pneuma-base/kernel'
import { sandbox, tempDir } from './helpers.js'

describe('plugin new', () => {
  const sb = sandbox()
  const packages = tempDir('pb-packages-')
  for (const file of [`pneuma-base-${PNEUMA_BASE_VERSION}.tgz`, `pneuma-base-sdk-${PNEUMA_BASE_VERSION}.tgz`]) writeFileSync(join(packages, file), '')

  it('writes a project named after its directory, depending on the two package files by a path that holds wherever the project moves; the deploy kind with its target; with no package files beside it, on the published version, naming the standard beside this command line and never the source repository', () => {
    const project = join(tempDir('pb-new-'), 'marks')
    const r = sb.run(['plugin', 'new', project, '--packages', packages, '--json'])
    expect(r.code, r.stderr).toBe(0)
    expect(r.json()).toMatchObject({ outcome: 'done', name: 'marks', kind: 'blank' })
    const manifest = JSON.parse(readFileSync(join(project, 'package.json'), 'utf8'))
    expect(manifest.devDependencies['pneuma-base']).toBe(`file:${packages}/pneuma-base-${PNEUMA_BASE_VERSION}.tgz`)
    expect(manifest.devDependencies['@pneuma-base/sdk']).toBe(`file:${packages}/pneuma-base-sdk-${PNEUMA_BASE_VERSION}.tgz`)
    expect(Object.keys(manifest.scripts)).toEqual(['build', 'test', 'install-local', 'i18n'])
    const index = readFileSync(join(project, 'src/index.ts'), 'utf8')
    expect(index).toContain("pluginName('marks')")
    expect(index).not.toContain('{{name}}')
    expect(readFileSync(join(project, 'src/cognition.md'), 'utf8')).toContain('pneuma-base @{{授权的名字}} say marks notes/plan.md')
    expect(readFileSync(join(project, 'README.md'), 'utf8')).toContain('| `src/ui/panel.html` |')
    expect(readFileSync(join(project, 'README.md'), 'utf8')).toContain('node_modules/pneuma-base/PLUGINS.md')

    const site = join(tempDir('pb-new-'), 'site')
    const deploy = sb.run(['plugin', 'new', site, '--kind', 'deploy', '--name', 'my-site', '--packages', packages, '--json'])
    expect(deploy.code, deploy.stderr).toBe(0)
    expect(deploy.json().files).toContain('src/target.ts')
    expect(readFileSync(join(site, 'src/index.ts'), 'utf8')).toContain("deployPlugin('my-site', localTarget")

    const toRepository = /仓库|pack:dist|dist-packages/
    const unpacked = join(tempDir('pb-new-'), 'unpacked')
    const loose = sb.run(['plugin', 'new', unpacked])
    expect(loose.code, loose.stderr).toBe(0)
    // The standard it names is the one beside this command line; package-files.slow.test.ts follows it into an installed package.
    expect(loose.stdout).toContain(fileURLToPath(new URL('../../../PLUGINS.md', import.meta.url)))
    expect(loose.stdout).toContain('--packages <包文件目录>')
    expect(loose.stdout).not.toMatch(toRepository)
    expect(JSON.parse(readFileSync(join(unpacked, 'package.json'), 'utf8')).devDependencies['pneuma-base']).toBe(`^${PNEUMA_BASE_VERSION}`)
  })

  it('writes nothing: with --help it prints its own usage; it refuses a directory that is not empty, package files that are not there, a name or kind that cannot be, never sending a reader to the source repository', () => {
    const where = tempDir('pb-new-')
    const help = sb.run(['plugin', 'new', join(where, 'x'), '--help'])
    expect(help.code).toBe(0)
    expect(help.stdout).toMatch(/^用法：pneuma-base plugin new <目录> \[--kind blank\|deploy\] \[--name <插件名称>\] \[--packages <包文件目录>\]\n/)
    for (const flag of ['--kind', '--name', '--packages']) expect(help.stdout, flag).toContain(`\n  ${flag}`)
    expect(help.stdout).not.toContain('基本命令：')
    expect(sb.run(['plugin', 'new', '--help']).stdout).toBe(help.stdout)
    expect(readdirSync(where)).toEqual([])

    const toRepository = /仓库|pack:dist|dist-packages/
    expect(help.stdout).not.toMatch(toRepository)
    const full = tempDir('pb-new-')
    mkdirSync(join(full, 'x'))
    expect(sb.run(['plugin', 'new', full, '--name', 'x', '--packages', packages, '--json']).json()).toMatchObject({ outcome: 'refused', reason: 'not-empty' })
    const empty = join(tempDir('pb-new-'), 'empty-one')
    const missing = sb.run(['plugin', 'new', empty, '--packages', tempDir('pb-none-'), '--json'])
    expect(missing.json()).toMatchObject({ outcome: 'refused', reason: 'no-package-files' })
    expect(missing.stdout).not.toMatch(toRepository)
    for (const args of [['--name', 'Bad_Name'], ['--name', 'find'], ['--kind', 'website']]) {
      const r = sb.run(['plugin', 'new', empty, ...args, '--packages', packages])
      expect(r.code, args.join(' ')).toBe(1)
      expect(r.stderr, args.join(' ')).toContain('用法错误')
    }
    expect(readdirSync(join(empty, '..'))).toEqual([])
  })
})
