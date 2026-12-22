import { expect, test, type Page, type Route } from '@playwright/test'
import { button, login } from './helpers'

const session = '**/mind.v1.WorkspaceService/GetSession'
const board = '**/mind.v1.BoardService/GetBoard'

function unavailable(route: Route) {
  return route.fulfill({
    status: 503,
    json: { code: 'unavailable', message: 'private server diagnostic' },
  })
}

async function refocus(page: Page) {
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
}

test('a missing route has a localized way home', async ({ page }) => {
  await page.goto('/nowhere')
  await expect(page.getByRole('heading')).toHaveText('Page not found')
  await expect(page.getByText('404', { exact: true })).toBeVisible()
  await button(page, 'Русский').click()
  await expect(page.getByRole('heading')).toHaveText('Страница не найдена')
  await page.getByRole('link', { name: 'На главную' }).click()
  await expect(page.getByLabel('Локальный аккаунт')).toBeVisible()
})

test('shimmer on first visit, recover from an outage without losing the URL', async ({
  page,
}) => {
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })

  await page.route(
    session,
    async (route) => {
      await gate
      await unavailable(route)
    },
    { times: 1 },
  )
  await page.goto('/invite/example')
  await expect(page.locator('[aria-busy=true] .shimmer').first()).toBeVisible()
  await expect(page.locator('body')).not.toContainText(/loading|connecting/i)
  release()
  await expect(page.getByText('503', { exact: true })).toBeVisible()
  await expect(page.locator('body')).not.toContainText(
    'private server diagnostic',
  )
  await button(page, 'Retry').click()
  await expect(page.getByRole('heading')).toHaveText('Join a workspace')
  await expect(page).toHaveURL(/\/invite\/example$/)
})

test('a transient refresh error keeps the board, loss of access clears it', async ({
  page,
}) => {
  // Keep the live socket idle so only the retry button can recover the board.
  await page.routeWebSocket('**/live/*', () => {})
  await login(page)
  await page.route(
    board,
    unavailable,
    { times: 1 },
  )
  await refocus(page)

  const snackbar = page.locator('.snackbar')

  await expect(snackbar).toContainText('temporarily unavailable')
  await expect(page.getByRole('toolbar')).toBeVisible()
  await expect(page.locator('.failure')).toHaveCount(0)

  const recovered = page.waitForResponse(board)

  await button(page, 'Retry').click()
  expect((await recovered).ok()).toBe(true)
  await expect(snackbar).toHaveCount(0)
  await page.route(
    board,
    (route) =>
      route.fulfill({
        status: 403,
        json: { code: 'permission_denied' },
      }),
    { times: 1 },
  )
  await refocus(page)
  await expect(page.getByRole('heading')).toHaveText('Access denied')
  await expect(page.getByRole('toolbar')).toHaveCount(0)
  await expect(page.locator('.board-root')).toHaveCount(0)
  await expect(snackbar).toHaveCount(0)
})
