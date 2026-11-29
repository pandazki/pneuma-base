// C9: one skill for claude and one for codex, each with the library's location and the grant's
// name, front matter name and description, description at most 1536 characters; and the grant's
// local copy. What a revoked grant's copy meets is put-and-archive.test.ts's (@grant).
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { sandbox, tempDir, type Sandbox } from './helpers.js'

let sb: Sandbox
let lib: string
beforeAll(() => {
  sb = sandbox()
  lib = join(tempDir(), 'lib')
  expect(sb.run(['init', lib]).code).toBe(0)
})

function frontMatter(text: string): Record<string, string> {
  const match = /^---\n([\s\S]*?)\n---\n/.exec(text)
  if (!match) throw new Error('no front matter')
  return Object.fromEntries((match[1] as string).split('\n').map((line) => [line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 1).trim()]))
}

describe('skill install', () => {
  it('writes a skill for claude, codex or any agent, and the grant’s local copy; tells the owner that Codex needs the library writable; refuses a grant it does not have', () => {
    for (const [grant, product, agent] of [['claude', 'claude-code', 'claude'], ['codex', 'codex', 'codex']] as const) {
      expect(sb.run(['grant', 'create', grant, '--library', lib, '--agent', product]).code).toBe(0)
      const target = tempDir('pb-skills-')
      const r = sb.run(['skill', 'install', grant, '--agent', agent, '--dir', target, '--json'])
      expect(r.code, r.stderr).toBe(0)

      const skill = readFileSync(join(target, `pneuma-base-${grant}`, 'SKILL.md'), 'utf8')
      const meta = frontMatter(skill)
      expect(meta.name).toBe(`pneuma-base-${grant}`)
      expect(meta.description?.length).toBeGreaterThan(0)
      expect([...(meta.description ?? '')].length).toBeLessThanOrEqual(1536)
      expect(skill).toContain(`${lib}/PNEUMA-BASE.md`)
      expect(skill).toContain(`${join(sb.home, '.pneuma-base', 'bin', 'pneuma-base')} @${grant} start`)
      expect(skill).not.toContain('{{')

      const local = JSON.parse(readFileSync(join(sb.home, '.pneuma-base', 'grants', `${grant}.json`), 'utf8'))
      const config = JSON.parse(readFileSync(join(lib, '.pneuma-base', 'config.json'), 'utf8')) as { grants: { name: string; id: string }[] }
      expect(local).toEqual({ name: grant, library: lib, grant: config.grants.find((g) => g.name === grant)?.id })
    }
    // Codex runs in a sandbox: the owner is told to add the library to its writable directories; Claude needs no such hint.
    expect(sb.run(['skill', 'install', 'codex', '--agent', 'codex', '--dir', tempDir('pb-skills-')]).stdout).toContain(`codex --add-dir ${lib}`)
    expect(sb.run(['skill', 'install', 'claude', '--agent', 'claude', '--dir', tempDir('pb-skills-'), '--json']).json().data.hint).toBeUndefined()

    const target = tempDir('pb-skills-')
    expect(sb.run(['skill', 'install', 'nobody', '--agent', 'claude', '--dir', target]).code).toBe(2)
    sb.run(['grant', 'create', 'agy', '--library', lib, '--agent', 'antigravity'])
    const defaulted = sb.run(['skill', 'install', 'agy', '--dir', target, '--json'])
    expect(defaulted.code, defaulted.stderr).toBe(0)
    expect(existsSync(join(target, 'pneuma-base-agy', 'SKILL.md'))).toBe(true)
    const custom = tempDir('pb-skills-cursor-')
    const explicit = sb.run(['skill', 'install', 'agy', '--agent', 'cursor', '--dir', custom, '--json'])
    expect(explicit.code, explicit.stderr).toBe(0)
    expect(existsSync(join(custom, 'pneuma-base-agy', 'SKILL.md'))).toBe(true)
  })
})
