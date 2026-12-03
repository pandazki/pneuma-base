// Help lists the owner commands the owner face has for the library at hand: the kernel's without a
// library, and with one, those of the plugins enabled in it. Which commands are gated, and how, is
// packages/kernel/test/owner.test.ts's.
import { join } from 'node:path'
import { PNEUMA_BASE_VERSION } from '@pneuma-base/kernel'
import { describe, expect, it } from 'vitest'
import { sandbox, tempDir } from './helpers.js'

describe('--help', () => {
  const sb = sandbox()
  const lib = join(tempDir(), 'lib')
  expect(sb.run(['init', lib]).code).toBe(0)

  it('lists the kernel’s owner commands without a library and says how to see a library’s; with one, its plugins’ commands, following plugin enable; its agent part names no delete', () => {
    const r = sb.run(['--help'])
    expect(r.code).toBe(0)
    expect(r.stdout).toContain('  grant create <授权名称> --agent <授权对象> [--area <子文件夹>] [--read-only]')
    expect(r.stdout).toContain('  archive purge\n')
    expect(r.stdout).toContain('pneuma-base --help --library <资料库目录>')
    expect(r.stdout).not.toContain('held')
    // The agent's part, above the owner's commands (removing a secret there is the owner's).
    expect(r.stdout.slice(0, r.stdout.indexOf('\n所有者：'))).not.toMatch(/delete|删除/)

    expect(sb.run(['--help', '--library', lib]).stdout).toContain('  ledger copies restore <库内路径或条目编号> [--fingerprint <内容哈希>] --to <新路径>\n')
    expect(sb.run(['--help', '--library', lib]).stdout).not.toContain('deploy publish')
    expect(sb.run(['plugin', 'enable', 'deploy', '--library', lib]).code).toBe(0)
    const withDeploy = sb.run(['--library', lib, '--help']).stdout
    expect(withDeploy).toContain('  deploy publish <库内路径>\n')
    expect(withDeploy).toContain('  deploy sync\n')
  })

  it('--version prints the version and exits 0; the usage names it', () => {
    const r = sb.run(['--version'])
    expect(r.code, r.stderr).toBe(0)
    expect(r.stdout.trim()).toBe(PNEUMA_BASE_VERSION)
    expect(sb.run(['--help']).stdout).toContain('--version')
  })
})
