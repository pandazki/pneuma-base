import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defineConfig } from '@playwright/test'

// The management UI in the installed Google Chrome, against real servers started by the command line,
// which speak the product's source language whatever this machine speaks.
process.env.PNEUMA_BASE_LANG = 'zh'
export default defineConfig({
  testDir: '.',
  testMatch: '*.spec.ts',
  timeout: 60_000,
  expect: { timeout: 8_000 },
  // Half the machine's processors here; CI's runner has four, and two there leave room for the servers.
  workers: process.env.CI ? 2 : '50%',
  reporter: [['list']],
  outputDir: join(tmpdir(), 'pneuma-base-e2e-results'),
  use: {
    channel: 'chrome',
    headless: true,
    viewport: { width: 1440, height: 900 },
    locale: 'zh-CN',
  },
})
