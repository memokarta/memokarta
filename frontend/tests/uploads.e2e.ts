import { expect, test } from '@playwright/test'
import { button, login, newSpace, rpc } from './helpers'

test('drop a portrait image on a moved tile and persist its proportions', async ({
  page,
}) => {
  await login(page)
  await newSpace(page)
  await button(page, 'Upload image or file').click()

  const tile = page.locator('.react-flow__node-upload')
  const target = button(page, 'Choose a file')
  const boardId = new URL(page.url()).pathname
    .split('/')
    .pop()
  const original = await rpc(
    page,
    'BoardService/GetBoard',
    { id: boardId },
  )

  expect(original.board.placements ?? []).toHaveLength(0)
  await target.hover()
  await page.mouse.down()
  await page.mouse.move(
    422,
    303,
    { steps: 10 },
  )
  await page.mouse.up()

  const box = (await tile.boundingBox())!
  const image = await page.screenshot({
    clip: { x: 0, y: 0, width: 120, height: 320 },
  })
  const transfer = await page.evaluateHandle((bytes) => {
    const data = new DataTransfer()
    const file = new File(
      [new Uint8Array(bytes)],
      'portrait.png',
      { type: 'image/png' },
    )

    data.items.add(file)

    return data
  }, Array.from(image))

  await target.dispatchEvent('drop', { dataTransfer: transfer })
  await expect(tile).toHaveCount(0)

  const card = page.locator('.kind-image')
  const asset = page.getByRole('img', { name: 'portrait.png' })

  await expect(asset).toHaveAttribute('aria-busy', 'false')

  const placed = (await card.boundingBox())!

  expect(placed.width / placed.height).toBeCloseTo(120 / 320)
  expect(placed.x + placed.width / 2).toBeCloseTo(box.x + box.width / 2, 0)
  expect(placed.y + placed.height / 2).toBeCloseTo(box.y + box.height / 2, 0)
  await page.reload()
  await expect(asset).toBeVisible()

  const restored = (await card.boundingBox())!

  expect(restored.width / restored.height).toBeCloseTo(120 / 320)
})

test('failed uploads keep a usable tile and do not save empty nodes', async ({
  page,
}) => {
  await login(page)
  await newSpace(page)
  await button(page, 'Upload image or file').click()
  await page.route(
    '**/files/*?name=*',
    (route) => route.fulfill({ status: 503 }),
    { times: 1 },
  )

  const tile = page.locator('.upload-tile')
  const chooser = page.waitForEvent('filechooser')

  await button(page, 'Choose a file').click()
  await (await chooser).setFiles({
    name: 'notes.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('Reference'),
  })
  await expect(page.getByRole('alert')).toContainText('temporarily unavailable')
  await expect(tile).toHaveAttribute('aria-busy', 'false')
  await expect(button(page, 'Choose a file')).toBeEnabled()
  await button(page, 'Remove upload tile').click()
  await expect(tile).toHaveCount(0)
  await expect(page.locator('.react-flow__node-card')).toHaveCount(0)
})
