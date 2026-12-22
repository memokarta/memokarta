import { expect, type Page } from '@playwright/test'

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
