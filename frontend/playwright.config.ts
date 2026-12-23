import { resolve } from 'node:path'
import { defineConfig } from '@playwright/test'

const origin = 'http://127.0.0.1:' + (process.env.MIND_E2E_PORT ?? '32847')
const target = resolve(process.env.CARGO_TARGET_DIR ?? '../backend/target')
const output = resolve(process.env.MIND_E2E_OUTPUT ?? 'test-results')
const binary = resolve(target, 'debug/mind-server')

export default defineConfig({
  testDir: 'tests',
  testMatch: '**/*.e2e.ts',
  fullyParallel: true,
  workers: process.env.CI ? 4 : undefined,
  globalSetup: './tests/setup.ts',
  outputDir: output,
  use: { baseURL: origin, viewport: { width: 1366, height: 840 } },
  webServer: {
    command: '"' + binary + '"',
    url: origin + '/health',
    reuseExistingServer: false,
    env: {
      MIND_ENV: 'development',
      MIND_LOCAL_AUTH: 'true',
      MIND_OPERATORS: 'dev@mind.local',
      MIND_OPEN_REGISTRATION: 'false',
      MIND_ORIGIN: origin,
      MIND_BIND: new URL(origin).host,
      MIND_WEB_ROOT: resolve(process.env.MIND_WEB_ROOT ?? 'dist'),
      MIND_ASSET_DIR: resolve(output, 'assets'),
      MIND_S3_BUCKET: '',
      GOOGLE_CLIENT_ID: '',
      GOOGLE_CLIENT_SECRET: '',
      DATABASE_URL: process.env.MIND_TEST_POSTGRES || 'sqlite::memory:',
      RUST_LOG: 'warn',
    },
  },
})
