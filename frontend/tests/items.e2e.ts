import { expect, test } from '@playwright/test'
import { button, login, newSpace } from './helpers'

test('the card sheet keeps the draft, metadata and access controls together', async ({
  page,
}) => {
  await login(page)
  await newSpace(page)
  await button(page, 'Note').click()
  await page.getByLabel('Card text').press('Escape')
  await button(page, 'Details').click()

  const sheet = page.getByRole('dialog', { name: 'Note' })
  const title = sheet.getByLabel('Title', { exact: true })
  const body = sheet.getByLabel('Card text')
  const tags = sheet.getByLabel('Tags separated by commas')

  await expect(body).toBeFocused()
  await expect(tags).toBeHidden()
  await title.fill('Photography')
  await title.press('Enter')
  await expect(body).toBeFocused()
  await body.fill('Capture the morning light.')
  await expect(sheet.getByText('Saved', { exact: true })).toBeVisible()

  await button(page, 'Full screen').click()
  await button(page, 'Details').click()
  await tags.fill('trips, ideas')
  await button(page, 'Sky').click()
  await button(page, 'Backlinks').click()
  await expect(button(page, 'Home')).toBeVisible()
  await button(page, 'Details').click()
  await expect(tags).toHaveValue('trips, ideas')
  await expect(button(page, 'Sky')).toHaveAttribute('aria-pressed', 'true')
  await button(page, 'Save details').click()
  await expect(page.getByText('Details saved')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(tags).toBeHidden()
  await page.keyboard.press('Escape')
  await expect(button(page, 'Full screen')).toBeVisible()
  await button(page, 'Sharing and access').click()
  await expect(page.getByLabel('Who has access')).toBeVisible()
  await expect(button(page, 'Create read-only link')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(sheet).toBeVisible()
  await expect(page.getByLabel('Who has access')).toHaveCount(0)

  await page.setViewportSize({ width: 320, height: 640 })
  await page.reload()
  await expect(title).toHaveValue('Photography')
  await expect(body).toHaveValue('Capture the morning light.')
  await button(page, 'Details').click()
  await expect(tags).toHaveValue('trips, ideas')
  await expect(button(page, 'Close')).toBeInViewport()
  await expect(button(page, 'Version history')).toBeInViewport()
  await button(page, 'Close').click()
  await expect(page.locator('.kind-note')).toHaveAttribute('data-color', 'sky')
})

test('a failed title save offers retry without losing the text or leaving the sheet', async ({
  page,
}) => {
  await login(page)
  await newSpace(page)
  await button(page, 'Note').click()
  await page.getByLabel('Card text').press('Escape')
  await button(page, 'Details').click()
  await page.route(
    '**/mind.v1.BoardService/UpdateItem',
    (route) => route.fulfill({ status: 503, json: { code: 'unavailable' } }),
    { times: 1 },
  )

  const title = page.getByLabel('Title', { exact: true })
  const alert = page.getByRole('alert')

  await title.fill('My first draft')
  await button(page, 'Close').click()
  await expect(alert).toContainText('Could not save your title.')
  await expect(alert).toHaveClass(/snackbar/)
  await expect(title).toHaveValue('My first draft')
  await button(page, 'Retry').click()
  await expect(alert).toHaveCount(0)
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
  await button(page, 'Close').click()
  await expect(page.locator('.kind-note')).toContainText('My first draft')
})

test('the same sheet stays open while a document arrives', async ({ page }) => {
  await login(page)
  await newSpace(page)
  await button(page, 'Document').click()
  await page.getByLabel('Name', { exact: true }).press('Escape')

  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })

  await page.route(
    '**/mind.v1.BoardService/GetItem',
    async (route) => {
      await gate
      await route.continue()
    },
    { times: 1 },
  )
  await button(page, 'Details').click()

  const sheet = page.getByRole('dialog', { name: 'Document' })

  await expect(sheet.locator('.shimmer').first()).toBeVisible()

  const panel = await sheet.elementHandle()
  const overlay = await page.locator('[data-slot=sheet-overlay]').elementHandle()
  const width = await sheet.evaluate((element) => element.clientWidth)

  release()
  await expect(page.getByLabel('Document text')).toBeFocused()
  expect(await panel!.evaluate((element) => element.isConnected)).toBe(true)
  expect(await overlay!.evaluate((element) => element.isConnected)).toBe(true)
  expect(await sheet.evaluate((element) => element.clientWidth)).toBe(width)
})
