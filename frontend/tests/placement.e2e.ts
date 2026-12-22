import { expect, test } from '@playwright/test'
import { button, login, newSpace } from './helpers'

test('place named cards and a link without opening a dialog', async ({
  page,
}) => {
  await login(page)
  await newSpace(page)

  const names = ['Board', 'Document', 'Shape', 'Frame', 'Column', 'Collection']
  const field = page.getByLabel('Name', { exact: true })
  const dialog = page.getByRole('dialog')

  for (const kind of names) {
    if (kind === 'Board' || kind === 'Document') {
      await button(page, kind).click()
    } else {
      await button(page, 'More tools').click()
      await page.getByRole('menuitem', { name: kind, exact: true }).click()
    }

    const card = page.locator('.kind-' + kind.toLowerCase())

    await expect(card).toBeVisible()
    await expect(dialog).toHaveCount(0)
    await expect(field).toBeFocused()
    await field.fill('My ' + kind)
    await field.press('Enter')
    await expect(card).toContainText('My ' + kind)
  }

  await button(page, 'Link').click()

  const url = page.getByLabel('URL', { exact: true })

  await expect(dialog).toHaveCount(0)
  await expect(url).toBeFocused()
  await expect(url).toHaveAttribute('placeholder', 'Paste a link')
  await expect(page.locator('.kind-bookmark h3')).toHaveCount(0)
  await expect(button(page, 'Add branch')).toHaveCount(0)
  await url.fill('not a valid address')
  await url.press('Enter')
  await expect(page.getByRole('alert')).toHaveText('Enter a valid web link.')
  await expect(url).toBeFocused()
  await url.fill('example.org/notes')

  const saved = page.waitForResponse('**/mind.v1.BoardService/UpdateItem')

  await url.press('Enter')
  await expect(page.getByRole('link', { name: 'Visit link' })).toHaveAttribute(
    'href',
    'https://example.org/notes',
  )
  expect((await saved).ok()).toBe(true)
  await page.reload()

  for (const kind of names) {
    await expect(page.locator('.kind-' + kind.toLowerCase())).toContainText(
      'My ' + kind,
    )
  }

  await expect(page.locator('.kind-bookmark')).toContainText('example.org')
  await expect(dialog).toHaveCount(0)
})

test('type before placement is acknowledged, then edit or cancel on the board', async ({
  page,
}) => {
  await login(page)
  await newSpace(page)

  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })

  await page.route(
    '**/mind.v1.BoardService/ApplyChanges',
    async (route) => {
      await gate
      await route.continue()
    },
    { times: 1 },
  )
  await button(page, 'Document').click()

  const field = page.getByLabel('Name', { exact: true })
  const card = page.locator('.kind-document')

  await expect(field).toBeFocused()
  await field.fill('First title')
  await field.press('Enter')
  await expect(card).toContainText('First title')

  const saved = page.waitForResponse('**/mind.v1.BoardService/UpdateItem')

  release()
  expect((await saved).ok()).toBe(true)
  await button(page, 'Edit on canvas').click()
  await expect(field).toHaveValue('First title')
  await field.fill('Cancel this')
  await field.press('Escape')
  await expect(card).toContainText('First title')
  await page.keyboard.press('F2')
  await expect(field).toBeFocused()
  await field.fill('Second title')
  await page.mouse.click(100, 160)
  await expect(card).toContainText('Second title')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await card.dblclick()
  await expect(page.getByLabel('Document title')).toHaveValue('Second title')
})
