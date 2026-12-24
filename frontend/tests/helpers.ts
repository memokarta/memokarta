import { spawn, type ChildProcess } from 'node:child_process'
import { createServer } from 'node:net'
import { resolve } from 'node:path'
import { test as base, expect, type Page } from '@playwright/test'

const target = resolve(process.env.CARGO_TARGET_DIR ?? '../backend/target')
const output = resolve(process.env.MIND_E2E_OUTPUT ?? 'test-results')
const binary = resolve(target, 'debug/mind-server')
const webRoot = resolve(process.env.MIND_WEB_ROOT ?? 'dist')

function freePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const server = createServer()

    server.unref()
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()

      if (!address || typeof address === 'string') {
        server.close(() => reject(new Error('Failed to bind ephemeral port')))
        return
      }

      const { port } = address

      server.close((error) => (error ? reject(error) : resolvePort(port)))
    })
  })
}

async function waitForHealth(origin: string, child: ChildProcess) {
  const deadline = Date.now() + 30_000
  let exited: string | undefined

  child.once('exit', (code, signal) => {
    exited = `code=${code ?? 'null'} signal=${signal ?? 'null'}`
  })

  while (Date.now() < deadline) {
    if (exited) {
      throw new Error(`mind-server exited before becoming healthy (${exited})`)
    }

    try {
      const response = await fetch(origin + '/health')

      if (response.ok) return
    } catch {
      // Server is still binding.
    }

    await new Promise((done) => setTimeout(done, 25))
  }

  throw new Error(`Timed out waiting for mind-server at ${origin}/health`)
}

async function stopServer(child: ChildProcess) {
  if (child.exitCode !== null || child.signalCode !== null) return

  child.kill('SIGTERM')
  await new Promise<void>((done) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      done()
    }, 5_000)

    timer.unref()
    child.once('exit', () => {
      clearTimeout(timer)
      done()
    })
  })
}

export { expect }

export const test = base.extend<object, { serverOrigin: string }>({
  serverOrigin: [
    // eslint-disable-next-line no-empty-pattern
    async ({}, provide, workerInfo) => {
      const port = process.env.MIND_E2E_PORT
        ? Number(process.env.MIND_E2E_PORT) + workerInfo.parallelIndex
        : await freePort()
      const origin = `http://127.0.0.1:${port}`
      const postgres = process.env.MIND_TEST_POSTGRES
      const databaseUrl = postgres
        ? postgres.replaceAll('{worker}', String(workerInfo.parallelIndex))
        : 'sqlite::memory:'
      const child = spawn(binary, [], {
        stdio: 'inherit',
        env: {
          ...process.env,
          MIND_ENV: 'development',
          MIND_LOCAL_AUTH: 'true',
          MIND_OPERATORS: 'dev@mind.local',
          MIND_OPEN_REGISTRATION: 'false',
          MIND_ORIGIN: origin,
          MIND_BIND: `127.0.0.1:${port}`,
          MIND_WEB_ROOT: webRoot,
          MIND_ASSET_DIR: resolve(output, 'assets'),
          MIND_S3_BUCKET: '',
          GOOGLE_CLIENT_ID: '',
          GOOGLE_CLIENT_SECRET: '',
          DATABASE_URL: databaseUrl,
          RUST_LOG: 'warn',
        },
      })

      try {
        await waitForHealth(origin, child)
        await provide(origin)
      } finally {
        await stopServer(child)
      }
    },
    { scope: 'worker' },
  ],
  baseURL: async ({ serverOrigin }, provide) => {
    await provide(serverOrigin)
  },
})

export const button = (page: Page, name: string) =>
  page.getByRole('button', { name, exact: true })

export async function login(page: Page) {
  await page.goto('/')
  await page.getByLabel('Display name').fill('Alex')
  await button(page, 'Continue locally').click()
  await expect(page.getByRole('toolbar')).toBeVisible()
}

export async function newSpace(page: Page) {
  await button(page, 'Switch workspace').click()
  await page.getByRole('menuitem', { name: 'New organization' }).click()
  await page.getByLabel('Organization name').fill('Studio')
  await button(page, 'Create organization').click()
  await expect(button(page, 'Switch workspace')).toHaveText('Studio')
  await expect(page.locator('.react-flow__node')).toHaveCount(0)
}

export async function openNewDocument(page: Page) {
  await button(page, 'Document').click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.getByLabel('Name', { exact: true }).press('Escape')
  await button(page, 'Details').click()
}

export async function settledViewport(page: Page) {
  const viewport = page.locator('.react-flow__viewport')

  await expect(viewport).toBeVisible()
  await viewport.evaluate(
    (element) =>
      new Promise<void>((resolve) => {
        let previous = element.style.transform
        let stable = 0

        function tick() {
          const current = element.style.transform

          if (current === previous) {
            stable++
            if (stable >= 2) {
              resolve()
              return
            }
          } else {
            previous = current
            stable = 0
          }

          requestAnimationFrame(tick)
        }

        requestAnimationFrame(tick)
      }),
  )
}

export async function rpc(
  page: Page,
  method: string,
  body: Record<string, unknown> = {},
) {
  const origin = new URL(page.url()).origin
  const response = await page.request.post(origin + '/rpc/mind.v1.' + method, {
    data: body,
    headers: { Origin: origin },
  })

  expect(response.status(), method).toBe(200)

  return response.json()
}
