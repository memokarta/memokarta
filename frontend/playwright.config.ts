import { resolve } from 'node:path'
import { defineConfig } from '@playwright/test'

const output = resolve(process.env.MIND_E2E_OUTPUT ?? 'test-results')
const postgres = process.env.MIND_TEST_POSTGRES
const sharedPostgres = Boolean(postgres && !postgres.includes('{worker}'))

export default defineConfig({
  testDir: 'tests',
  testMatch: '**/*.e2e.ts',
  fullyParallel: true,
  workers: sharedPostgres ? 1 : process.env.CI ? 4 : undefined,
  outputDir: output,
  use: { viewport: { width: 1366, height: 840 } },
})
