// C11, K4: the kernel imports no plugin, not the command line and not the viewer; plugins reach the
// kernel only through its package. Run 2 C9: the viewer imports no plugin package, and its page
// takes only types from the kernel. The lint rules go red on deliberate violations.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ESLint } from 'eslint'
import { describe, expect, it } from 'vitest'

const root = fileURLToPath(new URL('../../..', import.meta.url))

async function restrictedImports(code: string, file: string): Promise<string[]> {
  const eslint = new ESLint({ cwd: root })
  const [result] = await eslint.lintText(code, { filePath: join(root, file) })
  return (result?.messages ?? []).filter((m) => m.ruleId === 'no-restricted-imports' || m.ruleId === '@typescript-eslint/no-restricted-imports').map((m) => m.message)
}

const dependencies = (pkg: string): Record<string, Record<string, string> | undefined> => JSON.parse(readFileSync(join(root, 'packages', pkg, 'package.json'), 'utf8'))

/** [who imports, the import, the file it is in, whether the rule flags it]. */
const IMPORTS: [name: string, code: string, file: string, flagged: boolean][] = [
  ['kernel → plugin package', `import { ledger } from '@pneuma-base/plugin-ledger'\nexport { ledger }\n`, 'packages/kernel/src/violation.ts', true],
  ['kernel → command line by path', `export * from '../../cli/src/main.js'\n`, 'packages/kernel/src/violation.ts', true],
  ['kernel → viewer package', `export { startServer } from '@pneuma-base/viewer'\n`, 'packages/kernel/src/violation.ts', true],
  ['kernel → viewer by path', `export * from '../../viewer/src/server/index.js'\n`, 'packages/kernel/src/violation.ts', true],
  ['plugin → kernel files', `export * from '../../kernel/src/types.js'\n`, 'packages/plugin-ledger/src/violation.ts', true],
  ['plugin → another plugin package', `export * from '@pneuma-base/plugin-other'\n`, 'packages/plugin-ledger/src/violation.ts', true],
  ['plugin → another plugin by path', `export * from '../../plugin-ledger/src/index.js'\n`, 'packages/plugin-version/src/violation.ts', true],
  ['plugin → viewer', `export { startServer } from '@pneuma-base/viewer'\n`, 'packages/plugin-ledger/src/violation.ts', true],
  ['plugin → command line', `export * from '@pneuma-base/cli'\n`, 'packages/plugin-version/src/violation.ts', true],
  ['plugin → kernel package', `export type { Plugin } from '@pneuma-base/kernel'\n`, 'packages/plugin-ledger/src/ok.ts', false],
  ['viewer → plugin package', `export { ledger } from '@pneuma-base/plugin-ledger'\n`, 'packages/viewer/src/server/violation.ts', true],
  ['viewer → plugin by path', `export * from '../../../plugin-ledger/src/index.js'\n`, 'packages/viewer/src/server/violation.ts', true],
  ['viewer → kernel by path', `export * from '../../../kernel/src/types.js'\n`, 'packages/viewer/src/server/violation.ts', true],
  ['page → plugin types', `import type { Plugin } from '@pneuma-base/plugin-ledger'\nexport type P = Plugin\n`, 'packages/viewer/web/src/violation.tsx', true],
  ['page → kernel code', `import { agentFace } from '@pneuma-base/kernel'\nexport const f = agentFace\n`, 'packages/viewer/web/src/violation.tsx', true],
  ['page → kernel types', `import type { Block } from '@pneuma-base/kernel'\nexport type B = Block\n`, 'packages/viewer/web/src/ok.tsx', false],
  ['sdk → kernel package', `export * from '@pneuma-base/kernel'\n`, 'packages/sdk/src/violation.ts', true],
  ['sdk → kernel by path', `export * from '../../kernel/src/paths.js'\n`, 'packages/sdk/src/violation.ts', true],
  ['sdk → command line', `export * from '@pneuma-base/cli'\n`, 'packages/sdk/src/violation.ts', true],
  ['sdk → viewer', `export * from '@pneuma-base/viewer'\n`, 'packages/sdk/src/violation.ts', true],
  ['sdk → plugin package', `export * from '@pneuma-base/plugin-ledger'\n`, 'packages/sdk/src/violation.ts', true],
  ['sdk → plugin by path', `export * from '../../plugin-ledger/src/index.js'\n`, 'packages/sdk/src/violation.ts', true],
  ['sdk → its own files', `export * from './types.js'\n`, 'packages/sdk/src/ok.ts', false],
]

describe('dependency direction', () => {
  it('flags each import against the direction, once, and leaves the allowed ones alone', async () => {
    for (const [name, code, file, flagged] of IMPORTS) {
      const messages = await restrictedImports(code, file)
      expect(messages, name).toHaveLength(flagged ? 1 : 0)
      if (name === 'kernel → plugin package') expect(messages[0], name).toContain('K4')
    }
  })

  it('in the packages’ dependencies: each plugin on the kernel or the sdk alone, the viewer on the kernel and no plugin, the kernel on the sdk, the sdk on nothing', () => {
    for (const dir of readdirSync(join(root, 'packages')).filter((d) => d.startsWith('plugin-'))) {
      const ours = Object.keys(dependencies(dir).dependencies ?? {}).filter((d) => d.startsWith('@pneuma-base/'))
      expect(ours.length, dir).toBe(1)
      expect(['@pneuma-base/kernel', '@pneuma-base/sdk'], dir).toContain(ours[0])
    }
    const viewer = dependencies('viewer')
    expect(Object.keys(viewer.dependencies ?? {}), 'viewer').toEqual(['@pneuma-base/kernel'])
    // The page builds with the sdk, the contract alone, for the frame kit's list of tokens.
    expect(Object.keys(viewer.devDependencies ?? {}).filter((d) => d.startsWith('@pneuma-base/')), 'viewer dev').toEqual(['@pneuma-base/sdk'])
    expect(Object.keys(dependencies('kernel').dependencies ?? {}), 'kernel').toEqual(['@pneuma-base/sdk'])
    expect(dependencies('sdk').dependencies ?? {}, 'sdk').toEqual({})
  })
})
