import { expect, test } from '@playwright/test'
import { button, login, newSpace } from './helpers'

test('undo a branch, arrange the mind map and lasso a sketch', async ({
  page,
}) => {
  await login(page)
  await newSpace(page)
  await button(page, 'Note').click()

  const text = page.getByLabel('Card text')
  const cards = page.locator('.kind-note')
  const edges = page.locator('.react-flow__edge')

  await text.fill('Initial idea')
  await text.press('Escape')
  await button(page, 'Add branch').click()
  await text.fill('Next step')
  await text.press('Escape')
  await expect(edges).toHaveCount(1)
  await button(page, 'Undo').click()
  await expect(cards).toHaveCount(1)
  await expect(edges).toHaveCount(0)
  await button(page, 'Redo').click()
  await expect(edges).toHaveCount(1)
  await expect(page.getByText('Next step')).toBeVisible()

  await page.keyboard.press('Escape')
  await cards.first().click()
  await cards.last().click({ modifiers: ['Shift'] })
  await button(page, 'Auto layout selection').click()
  await expect(button(page, 'Undo')).toBeEnabled()
  await button(page, 'Group in a frame').click()
  await expect(page.locator('.kind-frame')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await button(page, 'Draw').click()
  await page.mouse.move(150, 160)
  await page.mouse.down()
  await page.mouse.move(
    315,
    213,
    { steps: 10 },
  )
  await page.mouse.move(
    405,
    130,
    { steps: 10 },
  )
  await page.mouse.up()

  const path = page.locator('.kind-drawing path')

  await expect(path).toHaveAttribute('d', /169\.0 87\.0/)
  await button(page, 'More tools').click()
  await page.getByText('Lasso select').click()
  await page.mouse.move(110, 115)
  await page.mouse.down()

  for (const [x, y] of [
    [420, 115],
    [420, 250],
    [110, 250],
    [110, 115],
  ]) {
    await page.mouse.move(
      x,
      y,
      { steps: 10 },
    )
  }

  await page.mouse.up()
  await expect(page.locator('.selected .kind-drawing')).toHaveCount(1)
  await page.reload()
  await expect(cards).toHaveCount(2)
  await expect(edges).toHaveCount(1)
  await expect(page.locator('.kind-frame')).toHaveCount(1)
  await expect(path).toHaveCount(1)
})

test('collect selected cards and edit an original from the collection', async ({
  page,
}) => {
  await login(page)
  await newSpace(page)

  const text = page.getByLabel('Card text')

  for (const idea of ['Sketch', 'Reference']) {
    await button(page, 'Note').click()
    await text.fill(idea)
    await text.press('Escape')
    await expect(page.getByText(idea, { exact: true })).toBeVisible()
  }

  await page.getByText('Sketch', { exact: true }).click()
  await page
    .getByText('Reference', { exact: true })
    .click({ modifiers: ['Shift'] })
  await button(page, 'Create collection from selection').click()
  await page.getByLabel('Name', { exact: true }).fill('Ideas')
  await button(page, 'Create').click()
  await expect(page.locator('.collection-table tbody tr')).toHaveCount(2)
  await page.locator('.collection-table').getByText('Sketch').click()
  await text.fill('Updated sketch')
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
  await button(page, 'Close').click()
  await expect(page.locator('.kind-note')).toHaveCount(2)
  await expect(page.getByText('Updated sketch')).toBeVisible()
  await page.locator('.kind-collection').dblclick()
  await expect(page.locator('.collection-table')).toContainText('Updated sketch')
})
