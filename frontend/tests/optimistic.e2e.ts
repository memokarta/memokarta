import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'
import { button, login, newSpace, rpc } from './helpers'

test('rejecting a local placement preserves concurrent changes', async ({
  page,
}) => {
  await login(page)
  await newSpace(page)

  let reject!: () => void
  const gate = new Promise<void>((resolve) => {
    reject = resolve
  })

  await page.route(
    '**/mind.v1.BoardService/ApplyChanges',
    async (route) => {
      await gate
      await route.fulfill({ status: 503, json: { code: 'unavailable' } })
    },
    { times: 1 },
  )
  await button(page, 'Note').click()

  const cards = page.locator('.kind-note')

  await expect(cards).toHaveCount(1)
  await expect(button(page, 'Undo')).toBeDisabled()
  await expect(page.getByRole('dialog')).toHaveCount(0)

  const itemId = randomUUID()
  const boardId = new URL(page.url()).pathname
    .split('/')
    .pop()

  await rpc(
    page,
    'BoardService/ApplyChanges',
    {
      boardId,
      operationId: randomUUID(),
      create: [{ id: itemId, kind: 'note', content: { text: 'Remote note' } }],
      place: [{ id: randomUUID(), itemId, width: 246, height: 188, x: 70, y: 80 }],
    },
  )
  await expect(cards).toHaveCount(2)
  reject()
  await expect(page.getByRole('alert')).toContainText('temporarily unavailable')
  await expect(cards).toHaveCount(1)
  await expect(cards).toHaveText('Remote note')
  await expect(button(page, 'Undo')).toBeDisabled()
})

test('a checklist edit appears immediately and rolls back on rejection', async ({
  page,
}) => {
  await login(page)
  await newSpace(page)
  await button(page, 'More tools').click()
  await page.getByRole('menuitem', { name: 'Checklist' }).click()

  const body = page.getByLabel('Card text')

  await body.fill('Get paint\n\nPack brushes')
  await body.press('Escape')

  const task = button(page, 'Pack brushes')
  let reject!: () => void
  const gate = new Promise<void>((resolve) => {
    reject = resolve
  })

  await page.route(
    '**/mind.v1.BoardService/UpdateItem',
    async (route) => {
      await gate
      await route.fulfill({ status: 409, json: { code: 'aborted' } })
    },
    { times: 1 },
  )
  await task.click()
  await expect(task).toHaveAttribute('aria-pressed', 'true')
  reject()
  await expect(page.getByRole('alert')).toContainText('changed')
  await expect(task).toHaveAttribute('aria-pressed', 'false')
  await task.click()
  await expect(task).toHaveAttribute('aria-pressed', 'true')
  await expect(button(page, 'Get paint')).toHaveAttribute('aria-pressed', 'false')
})
