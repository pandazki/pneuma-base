import { configDefaults, defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['packages/*/test/**/*.test.ts'],
    exclude: [...configDefaults.exclude, 'packages/*/test/**/*.slow.test.ts'],
    // A test that needs more is too slow for this suite: it belongs in the slow one or should be cut.
    testTimeout: 30_000,
    hookTimeout: 30_000,
    globalSetup: ['./vitest.global-setup.ts'],
  },
})
