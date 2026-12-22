import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'
import { button, login, newSpace, rpc } from './helpers'

test('finishing a stroke does not detach or animate existing cards', async ({
  page,
}) => {
  await login(page)
  await newSpace(page)

  const boardId = new URL(page.url()).pathname
    .split('/')
    .pop()
  const create = Array.from({ length: 24 }, (_, i) => ({
    id: randomUUID(),
    kind: 'note',
    content: { text: 'Note ' + i },
  }))
  const place = create.map(({ id }, index) => ({
    id: 'ffffffff' + randomUUID().slice(8),
    itemId: id,
    x: (index % 8) * 156,
    y: Math.floor(index / 8) * 116,
    width: 140,
    height: 100,
  }))

  await rpc(
    page,
    'BoardService/ApplyChanges',
    { boardId, operationId: randomUUID(), create, place },
  )
  await expect(page.locator('.kind-note')).toHaveCount(create.length)
  await button(page, 'Draw').click()

  const observe = await page.evaluateHandle(() => {
    const cards = new Set(document.querySelectorAll('.react-flow__node-card'))
    let removals = 0

    const observer = new MutationObserver((changes) => {
      for (const change of changes) {
        for (const node of change.removedNodes) {
          if (node instanceof Element && cards.has(node)) removals++
        }
      }
    })

    observer.observe(document.querySelector('.react-flow__nodes')!, {
      childList: true,
    })

    return () => {
      observer.disconnect()

      return removals
    }
  })
  const synced = page.waitForResponse('**/mind.v1.BoardService/GetBoard')

  await page.mouse.move(400, 480)
  await page.mouse.down()
  await page.mouse.move(
    740,
    640,
    { steps: 24 },
  )
  await page.mouse.up()

  const stroke = page.locator('.kind-drawing')

  await expect(stroke).toHaveCount(1)
  await expect(stroke).toHaveCSS('animation-name', 'none')
  await (await synced).finished()
  await expect(button(page, 'Undo')).toBeEnabled()
  await page.evaluate(() => new Promise(requestAnimationFrame))
  expect(await observe.evaluate((stop) => stop())).toBe(0)
  await expect(page.locator('.kind-note')).toHaveCount(create.length)
})
