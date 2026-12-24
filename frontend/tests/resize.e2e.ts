import {
  button,
  expect,
  login,
  newSpace,
  rpc,
  settledViewport,
  test,
} from './helpers'

test('resize from every corner and side at a different zoom', async ({
  page,
}) => {
  await login(page)
  await newSpace(page)
  await button(page, 'Note').click()
  await page.getByLabel('Card text').press('Escape')
  await button(page, 'Zoom out').click()
  await expect(button(page, 'Reset zoom')).toHaveText('83%')
  await settledViewport(page)

  const node = page.locator('.react-flow__node-card')
  const id = new URL(page.url()).pathname
    .split('/')
    .pop()

  async function geometry() {
    const { board } = await rpc(
      page,
      'BoardService/GetBoard',
      { id },
    )
    const { x, y, width, height } = board.placements[0]

    return { x, y, width, height }
  }

  let previous = await geometry()
  let beforeUndo = previous
  const drags = [
    ['handle.bottom.right', 64, 54],
    ['handle.top.left', -44, -50],
    ['handle.top.right', 46, -37],
    ['handle.bottom.left', -42, 43],
    ['line.left', 32, 0],
    ['line.top', 0, 35],
    ['line.right', -30, 0],
    ['line.bottom', 0, -30],
  ] as const

  for (const [direction, dx, dy] of drags) {
    const handle = node.locator('.react-flow__resize-control.' + direction)
    const control = (await handle.boundingBox())!
    const box = (await node.boundingBox())!
    const x = control.x + control.width * 0.35
    const y = control.y + control.height * 0.35
    const isLeft = direction.endsWith('left')
    const isTop = direction.includes('top')
    const saved = page.waitForResponse('**/mind.v1.BoardService/ApplyChanges')

    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(
      x + dx,
      y + dy,
      { steps: 6 },
    )
    await page.mouse.up()
    expect((await saved).ok()).toBe(true)

    const current = await geometry()

    expect(current.x + (isLeft ? current.width : 0)).toBe(
      previous.x + (isLeft ? previous.width : 0),
    )
    expect(current.y + (isTop ? current.height : 0)).toBe(
      previous.y + (isTop ? previous.height : 0),
    )
    await expect
      .poll(async () => {
        const preview = (await node.boundingBox())!

        return Math.abs(preview.width - box.width - (isLeft ? -dx : dx))
      })
      .toBeLessThan(12)
    await expect
      .poll(async () => {
        const preview = (await node.boundingBox())!

        return Math.abs(preview.height - box.height - (isTop ? -dy : dy))
      })
      .toBeLessThan(12)
    beforeUndo = previous
    previous = current
  }

  await button(page, 'Undo').click()
  await expect.poll(geometry).toEqual(beforeUndo)
  await button(page, 'Redo').click()
  await expect.poll(geometry).toEqual(previous)
  await page.reload()
  await expect(node).toBeVisible()
  expect(await geometry()).toEqual(previous)
})
