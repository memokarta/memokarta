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
