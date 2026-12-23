import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { button, expect, login, newSpace, rpc, test } from './helpers'

async function place(page: Page, content: object, kind = 'record') {
  await login(page)
  await newSpace(page)

  const boardId = new URL(page.url()).pathname.split('/').pop()!
  const itemId = randomUUID()
  const positions = [50, 450].map((x) => ({
    id: randomUUID(),
    itemId,
    x,
    y: 180,
    width: 280,
    height: 160,
  }))

  await rpc(page, 'BoardService/ApplyChanges', {
    boardId,
    operationId: randomUUID(),
    create: [{ kind, id: itemId, content }],
    place: positions,
  })
  await page.goto('/b/' + boardId + '?item=' + itemId)

  return async () =>
    (await rpc(page, 'BoardService/GetItem', { id: itemId })).item
}

test('line actions open on the right, resolve and reopen across all placements', async ({
  page,
}) => {
  const item = await place(page, {
    title: 'Two versions',
    text: [
      'Intro',
      'A long line '.repeat(5),
      '',
      '```diff',
      ' First',
      '-Previous',
      '+' + 'Long line '.repeat(25),
      '```',
    ].join('\n'),
  })
  const popover = page.getByRole('dialog', { name: 'Notes' })
  const badges = page.locator('.action-badge')
  const after = button(page, 'Add note · Text · Line 7')
  const scroll = page.getByRole('region', { name: 'Source text' })

  await expect(after).toBeVisible()

  function rightInset() {
    return after.evaluate((button) => {
      const row = button.closest('[role="region"]')!

      return row.getBoundingClientRect().right - button.getBoundingClientRect().right
    })
  }

  const inset = await rightInset()

  expect(inset).toBeGreaterThanOrEqual(0)
  expect(inset).toBeLessThan(12)
  await scroll.evaluate((element) => {
    element.scrollLeft = element.scrollWidth
  })
  expect(await rightInset()).toBeCloseTo(inset, 0)
  await after.click()
  await expect(popover).toBeVisible()
  await expect(page.locator('.item-drawer')).toBeHidden()
  await button(page, 'Action needed').click()
  await page.getByLabel('Note text').fill('Review this line')
  await button(page, 'Name and source').click()
  await page.getByLabel('Attribution').fill('Team')
  await page.getByLabel('Note source URL').fill('https://example.org/details')
  await page.getByLabel('Note source label').fill('Source')
  await button(page, 'Save note').click()
  await expect(popover).toBeHidden()
  await expect(badges).toHaveText(['1', '1'])

  await button(page, 'Add note · Text · Line 2').click()
  await page.getByLabel('Note text').fill('A separate comment')
  await button(page, 'Save note').click()
  await expect(popover).toBeHidden()
  await expect(badges).toHaveText(['1', '1'])

  await page.setViewportSize({ width: 390, height: 844 })
  await button(page, 'View notes · Text · Line 7').click()
  await expect(popover).toContainText('Team')
  await expect(popover).not.toContainText('A separate comment')
  await expect(popover.getByRole('link')).toHaveAttribute(
    'href',
    'https://example.org/details',
  )

  const box = (await popover.boundingBox())!

  expect(box.x).toBeGreaterThanOrEqual(0)
  expect(box.x + box.width).toBeLessThanOrEqual(390)
  await button(page, 'Resolve').click()
  await expect(badges).toHaveCount(0)
  await expect
    .poll(async () => (await item()).content.notes[0].resolved)
    .toBe(true)
  await page.keyboard.press('Escape')
  await expect(popover).toBeHidden()
  await expect(button(page, 'Notes')).toBeVisible()
  await button(page, 'Notes').click()
  await popover.locator('summary').click()
  await button(page, 'Reopen').click()
  await expect(badges).toHaveText(['1', '1'])
  await page.keyboard.press('Escape')
  await button(page, 'Close').click()
  await page.setViewportSize({ width: 1200, height: 830 })
  await badges.first().click()
  await expect(popover).toContainText('A separate comment')
  await expect(popover).toContainText('Review this line')
})

test('jump to a virtual comparison line from a note and keep the comparison tabs usable', async ({
  page,
}) => {
  const rows = Array.from(
    { length: 620 },
    (_, index) => '+row ' + (index + 1),
  )

  await place(page, {
    title: 'Long comparison',
    text: ['```diff', '-Earlier', ...rows, '```'].join('\n'),
    notes: [
      {
        kind: 'info',
        text: 'Line note',
        anchor: { target: 'text', line: 603 },
      },
    ],
  })
  await page.getByRole('tab', { name: 'Before' }).click()
  await button(page, 'Notes').click()
  await page.locator('.note-quote').click()
  await expect(button(page, 'View notes · Text · Line 603')).toBeInViewport()
  await page.getByRole('tab', { name: 'Before' }).click()
  await expect(page.getByRole('region', { name: 'Source text' })).toContainText(
    'Earlier',
  )
})

test('document line notes follow inserted paragraphs and keep the original quote', async ({
  page,
}) => {
  const item = await place(
    page,
    { title: 'Journal', text: 'First\nSecond\nThird' },
    'document',
  )
  const body = page.getByLabel('Document text')

  await button(page, 'Add note · Text · Line 2').click()
  await expect(page.locator('.note-quote')).toContainText('Second')
  await page.getByLabel('Note text').fill('Check sources')
  await button(page, 'Save note').click()
  await expect(button(page, 'View notes · Text · Line 2')).toBeVisible()
  await body.locator('p').first().click()
  await page.keyboard.press('Home')
  await page.keyboard.type('Earlier')
  await page.keyboard.press('Enter')
  await expect
    .poll(async () => (await item()).content.notes[0].anchor)
    .toMatchObject({
      target: 'text',
      line: 3,
      quote: 'Second',
    })
  await expect(button(page, 'View notes · Text · Line 3')).toBeVisible()
})

test('turn an existing info note into an action without losing the source', async ({ page }) => {
  const item = await place(
    page,
    {
      text: 'Single line',
      notes: [{
        kind: 'info',
        text: 'Check the source',
        attribution: 'Writer',
        sourceUrl: 'https://example.org/read',
        anchor: { target: 'text', line: 1 },
      }],
    },
    'note',
  )
  const original = (await item()).content.notes[0]

  await expect(page.locator('.action-badge')).toHaveCount(0)
  await button(page, 'View notes · Text · Line 1').click()
  await button(page, 'Edit note').click()
  await button(page, 'Action needed').click()
  await button(page, 'Save note').click()
  await expect(page.locator('.action-badge')).toHaveText(['1', '1'])
  expect((await item()).content.notes[0]).toEqual({ ...original, kind: 'action' })
  await page.reload()
  await expect(page.locator('.action-badge')).toHaveText(['1', '1'])
})
