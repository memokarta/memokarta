import { randomUUID } from 'node:crypto'
import { button, expect, login, newSpace, rpc, test } from './helpers'

test('both sides of a card accept connections over the card face', async ({
  page,
}) => {
  await login(page)
  await newSpace(page)
  await button(page, 'Note').click()
  await page.getByLabel('Card text').press('Escape')
  await button(page, 'Document').click()
  await page.getByLabel('Name', { exact: true }).press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.keyboard.press('Escape')

  const nodes = page.locator('.react-flow__node-card')
  const note = nodes.filter({ has: page.locator('.kind-note') })
  const document = nodes.filter({ has: page.locator('.kind-document') })
  const source = note.locator('.react-flow__handle-right')
  const target = document.locator('.react-flow__handle-left')

  await document.hover()
  await target.hover({ position: { x: 10, y: 7 } })
  await note.click()
  await source.dragTo(target, {
    sourcePosition: { x: 4, y: 7 },
    targetPosition: { x: 10, y: 7 },
  })
  await expect(page.locator('.react-flow__edge')).toHaveCount(1)
})

test('use the keyboard with a Russian input layout and persist moves', async ({
  page,
}) => {
  await login(page)
  await newSpace(page)
  await page.keyboard.press('Shift+?')
  await expect(page.getByText('Keyboard shortcuts')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.evaluate(() => {
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'т', code: 'KeyN', bubbles: true }),
    )
  })

  const text = page.getByLabel('Card text')
  const id = new URL(page.url()).pathname.split('/').pop()!
  const node = page.locator('.react-flow__node')

  async function position() {
    const { board } = await rpc(page, 'BoardService/GetBoard', { id })

    return board.placements[0].x
  }

  await text.fill('Набросок')
  await text.press('Escape')
  await node.click()

  const start = await position()

  await node.press('ArrowRight')
  await expect.poll(position).toBeGreaterThan(start)
  await expect(button(page, 'Undo')).toBeEnabled()
  await page.keyboard.press('Control+z')
  await expect.poll(position).toBe(start)
  await expect(button(page, 'Redo')).toBeEnabled()
  await page.keyboard.press('Control+y')
  await expect.poll(position).toBeGreaterThan(start)
  await page.reload()
  await expect(node).toContainText('Набросок')
  await expect.poll(position).toBeGreaterThan(start)
})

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
  await page.getByLabel('Name', { exact: true }).press('Enter')
  await button(page, 'Details').click()
  await expect(page.locator('.collection-table tbody tr')).toHaveCount(2)
  await page.locator('.collection-table').getByText('Sketch').click()
  await text.fill('Updated sketch')
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
  await button(page, 'Close').click()
  await expect(page.getByRole('dialog', { name: 'Note' })).toBeHidden()
  await expect(page.locator('.kind-note')).toHaveCount(2)
  await expect(
    page.locator('.kind-note').getByText('Updated sketch', { exact: true }),
  ).toBeVisible()
  await page.locator('.kind-collection').dblclick()
  await expect(page.locator('.collection-table')).toContainText('Updated sketch')
})

test('lay out attachments separately and revoke access to the shared bytes', async ({
  page,
  browser,
}) => {
  await login(page)
  await newSpace(page)

  const image = await page.screenshot({
    clip: { x: 0, y: 0, width: 240, height: 100 },
  })
  const file = Buffer.from('Visual references')
  await button(page, 'Upload image or file').click()

  const chooser = page.waitForEvent('filechooser')

  await button(page, 'Choose a file').click()
  await (await chooser).setFiles([
    { name: 'Preview.png', mimeType: 'image/png', buffer: image },
    { name: 'Описание.txt', mimeType: 'text/plain', buffer: file },
  ])
  await expect(page.locator('.kind-image img')).toBeVisible()
  await expect(page.locator('.kind-file')).toContainText('Описание.txt')

  const preview = (await page.locator('.kind-image').boundingBox())!
  const attachment = (await page.locator('.kind-file').boundingBox())!

  expect(preview.width / preview.height).toBeCloseTo(2.4)
  expect(attachment.x).toBeGreaterThan(preview.x + preview.width)
  await button(page, 'Share').click()
  await button(page, 'Create read-only link').click()

  const visitor = await browser.newPage()
  const url = await page.getByLabel('Copy value').inputValue()

  await visitor.goto(url)
  await visitor.locator('.kind-file').click()

  const download = visitor.getByRole('link', { name: 'Download' })
  const href = await download.getAttribute('href')
  const endpoint = new URL(href!, url).href
  const response = await visitor.request.get(endpoint)

  expect(await response.body()).toEqual(file)
  await button(page, 'Revoke link').click()
  await expect(button(page, 'Revoke link')).toHaveCount(0)
  expect((await visitor.request.get(endpoint)).status()).toBe(404)
  await visitor.close()
})

test('middle-click dragging over a card link pans without opening a new tab', async ({
  page,
  context,
}) => {
  await login(page)
  await newSpace(page)

  const boardId = new URL(page.url()).pathname.split('/').pop()!
  const cardId = randomUUID()
  const placeId = randomUUID()

  await rpc(page, 'BoardService/ApplyChanges', {
    boardId,
    operationId: randomUUID(),
    create: [
      {
        id: cardId,
        kind: 'record',
        content: {
          title: 'Reference',
          properties: { display: 'compact' },
        },
      },
    ],
    place: [
      { id: placeId, itemId: cardId, x: 240, y: 200, width: 260, height: 120 },
    ],
  })
  await page.reload()

  const link = page.locator('.block-title')
  const viewport = page.locator('.react-flow__viewport')
  const transform = () => viewport.evaluate((el) => el.style.transform)

  await expect(link).toBeVisible()

  const box = (await link.boundingBox())!
  const startX = box.x + box.width / 2
  const startY = box.y + box.height / 2
  const before = await transform()
  const opened: string[] = []

  context.on('page', (popup) => opened.push(popup.url()))

  await page.mouse.move(startX, startY)
  await page.mouse.down({ button: 'middle' })
  await page.mouse.move(startX + 120, startY + 80, { steps: 6 })
  await page.mouse.up({ button: 'middle' })

  await expect.poll(transform).not.toBe(before)
  expect(opened).toEqual([])
  expect(context.pages()).toHaveLength(1)

  const afterBox = (await link.boundingBox())!
  const clickX = afterBox.x + afterBox.width / 2
  const clickY = afterBox.y + afterBox.height / 2
  const popup = context.waitForEvent('page')

  await page.mouse.move(clickX, clickY)
  await page.mouse.down({ button: 'middle' })
  await page.mouse.up({ button: 'middle' })

  const tab = await popup
  await expect(tab).toHaveURL(new RegExp('item=' + cardId))
  await tab.close()
})
