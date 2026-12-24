import { randomUUID } from 'node:crypto'
import {
  button,
  expect,
  login,
  newSpace,
  rpc,
  settledViewport,
  test,
} from './helpers'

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

test('every frame shows the stroke through a slow commit', async ({ page }) => {
  await login(page)
  await newSpace(page)
  await button(page, 'Zoom out').click()
  await expect(button(page, 'Reset zoom')).toHaveText('83%')
  await settledViewport(page)
  await button(page, 'Draw').click()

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
  await page.mouse.move(330, 210)
  await page.mouse.down()
  await page.mouse.move(
    565,
    360,
    { steps: 20 },
  )

  const frames = await page.evaluateHandle(() => {
    let empty = 0
    let frame = 0

    function check() {
      const lines = document.querySelectorAll<SVGPolylineElement>('.sketch polyline')
      const preview = Array.from(lines).some((line) => line.points.length > 1)
      const path = document.querySelector('.kind-drawing path')

      if (!preview && (!path || getComputedStyle(path).visibility !== 'visible')) {
        empty++
      }

      frame = requestAnimationFrame(check)
    }

    check()

    return () => {
      cancelAnimationFrame(frame)

      return empty
    }
  })

  await page.mouse.up()
  await expect(page.locator('.kind-drawing path')).toBeVisible()
  await expect(page.locator('.sketch polyline')).toHaveCount(1)
  await expect(button(page, 'Undo')).toBeDisabled()
  release()
  await expect(button(page, 'Undo')).toBeEnabled()
  expect(await frames.evaluate((stop) => stop())).toBe(0)
  await button(page, 'Undo').click()
  await expect(page.locator('.kind-drawing')).toHaveCount(0)
  await expect(page.locator('.sketch polyline')).toHaveCount(1)
})
