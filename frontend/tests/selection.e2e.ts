import { readFile } from 'node:fs/promises'
import { inflateSync } from 'node:zlib'
import { button, expect, login, newSpace, rpc, test } from './helpers'

function topLeftPngPixel(png: Buffer): [number, number, number, number] {
  expect(png.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))).toBe(true)

  const width = png.readUInt32BE(16)
  const colorType = png[25]
  const idatChunks: Buffer[] = []
  let offset = 8

  while (offset < png.length) {
    const length = png.readUInt32BE(offset)
    const type = png.subarray(offset + 4, offset + 8).toString('ascii')

    if (type === 'IDAT') {
      idatChunks.push(png.subarray(offset + 8, offset + 8 + length))
    }

    offset += 12 + length
  }

  const raw = inflateSync(Buffer.concat(idatChunks))
  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : 4
  const filter = raw[0]

  expect(width).toBeGreaterThan(0)
  // First pixel (x=0, y=0) has no left/top neighbor, so None/Sub/Up/Avg/Paeth all yield raw bytes.
  expect([0, 1, 2, 3, 4]).toContain(filter)

  return [
    raw[1],
    raw[2],
    raw[3],
    channels === 4 ? raw[4] : 255,
  ]
}

test('copy IDs, copy PNG, save PNG matching light and dark themes, and copy Markdown', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await login(page)
  await newSpace(page)

  const boardId = new URL(page.url()).pathname.split('/').pop()!
  const text = page.getByLabel('Card text')

  await button(page, 'Note').click()
  await text.fill('Alpha note')
  await text.press('Escape')
  await expect(page.getByText('Alpha note', { exact: true })).toBeVisible()

  await button(page, 'Note').click()
  await text.fill('Beta note')
  await text.press('Escape')
  await expect(page.getByText('Beta note', { exact: true })).toBeVisible()

  const { board } = await rpc(page, 'BoardService/GetBoard', { id: boardId })
  const alphaItem = board.items.find(
    (item: { content?: { text?: string } }) => item.content?.text === 'Alpha note',
  )
  const betaItem = board.items.find(
    (item: { content?: { text?: string } }) => item.content?.text === 'Beta note',
  )

  expect(alphaItem?.id).toBeTruthy()
  expect(betaItem?.id).toBeTruthy()

  // Single selection: Copy ID
  await page.getByText('Alpha note', { exact: true }).click()
  await button(page, 'Copy ID').click()
  await expect(
    page.getByRole('status').filter({ hasText: 'ID copied' }),
  ).toBeVisible()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    alphaItem.id,
  )

  // Multi-selection: Copy IDs
  await page
    .getByText('Beta note', { exact: true })
    .click({ modifiers: ['Shift'] })
  await button(page, 'Copy IDs').click()
  await expect(
    page.getByRole('status').filter({ hasText: '2 IDs copied' }),
  ).toBeVisible()

  const copiedIds = (
    await page.evaluate(() => navigator.clipboard.readText())
  ).split('\n')

  expect(copiedIds).toHaveLength(2)
  expect(new Set(copiedIds)).toEqual(new Set([alphaItem.id, betaItem.id]))

  // Copy as Markdown
  await button(page, 'More actions').click()
  await page.getByRole('menuitem', { name: 'Copy as Markdown' }).click()
  await expect(
    page.getByRole('status').filter({ hasText: 'Copied as Markdown' }),
  ).toBeVisible()
  const markdown = await page.evaluate(() => navigator.clipboard.readText())
  expect(markdown).toContain('Alpha note')
  expect(markdown).toContain('Beta note')
  expect(markdown).toContain('---')

  // Light theme: Save as PNG and verify light canvas background (#f7f7f5)
  const lightDownload = page.waitForEvent('download')
  await button(page, 'Save as PNG').click()
  const lightFile = await lightDownload
  expect(lightFile.suggestedFilename()).toMatch(/\.png$/)
  const lightBytes = await readFile((await lightFile.path())!)
  expect(topLeftPngPixel(lightBytes)).toEqual([0xf7, 0xf7, 0xf5, 0xff])

  // Copy as PNG writes an image/png item to clipboard
  await button(page, 'Copy as PNG').click()
  await expect(
    page.getByRole('status').filter({ hasText: 'PNG copied' }),
  ).toBeVisible()
  const clipboardPngSize = await page.evaluate(async () => {
    const items = await navigator.clipboard.read()
    const pngItem = items.find((item) => item.types.includes('image/png'))
    if (!pngItem) return 0
    const blob = await pngItem.getType('image/png')
    return blob.size
  })
  expect(clipboardPngSize).toBeGreaterThan(500)

  // Switch to Dark theme and verify PNG background matches dark canvas (#19191b)
  await page.evaluate(() => {
    document.documentElement.classList.add('dark')
  })
  const darkDownload = page.waitForEvent('download')
  await button(page, 'Save as PNG').click()
  const darkFile = await darkDownload
  const darkBytes = await readFile((await darkFile.path())!)
  expect(topLeftPngPixel(darkBytes)).toEqual([0x19, 0x19, 0x1b, 0xff])
})

test('bulk recolor, duplicate, align, distribute, select connected and ungroup frame', async ({
  page,
}) => {
  await login(page)
  await newSpace(page)

  const boardId = new URL(page.url()).pathname.split('/').pop()!
  const text = page.getByLabel('Card text')

  await button(page, 'Note').click()
  await text.fill('One')
  await text.press('Escape')
  await button(page, 'Add branch').click()
  await text.fill('Two')
  await text.press('Escape')
  await button(page, 'Note').click()
  await text.fill('Three')
  await text.press('Escape')

  // Select connected from "One" selects "Two" too
  await page.keyboard.press('Escape')
  await page.getByText('One', { exact: true }).click()
  await button(page, 'More actions').click()
  await page.getByRole('menuitem', { name: 'Select connected' }).click()
  await expect(page.locator('.react-flow__node-card.selected')).toHaveCount(2)

  // Bulk color change applies to all selected cards
  await button(page, 'Card color').click()
  await page.getByRole('button', { name: 'Sky' }).click()
  await expect(page.locator('.kind-note[data-color="sky"]')).toHaveCount(2)

  // Select all 3, align top, distribute horizontally
  await page.keyboard.press('Control+a')
  await expect(page.locator('.react-flow__node-card.selected')).toHaveCount(3)
  await button(page, 'Align and distribute').click()
  await page.getByRole('menuitem', { name: 'Align top' }).click()

  await expect
    .poll(async () => {
      const { board } = await rpc(page, 'BoardService/GetBoard', { id: boardId })
      return new Set(board.placements.map((p: { y: number }) => Math.round(p.y))).size
    })
    .toBe(1)

  await button(page, 'Align and distribute').click()
  await page.getByRole('menuitem', { name: 'Distribute horizontally' }).click()
  await expect(button(page, 'Undo')).toBeEnabled()

  // Duplicate single selected card with Ctrl+D and undo
  await page.keyboard.press('Escape')
  await page.getByText('Three', { exact: true }).click()
  await page.keyboard.press('Control+d')
  await expect(page.locator('.kind-note')).toHaveCount(4)
  await expect
    .poll(async () => {
      const { board } = await rpc(page, 'BoardService/GetBoard', { id: boardId })
      return board.placements.length
    })
    .toBe(4)
  await expect(button(page, 'Undo')).toBeEnabled()
  await page.keyboard.press('Control+z')
  await expect(page.locator('.kind-note')).toHaveCount(3)
  await expect(button(page, 'Undo')).toBeEnabled()

  // Group in a frame, then ungroup frame
  await page.keyboard.press('Control+a')
  await button(page, 'Group in a frame').click()
  await expect(page.locator('.kind-frame')).toHaveCount(1)
  await expect(button(page, 'Undo')).toBeEnabled()
  await button(page, 'More actions').click()
  await page.getByRole('menuitem', { name: 'Ungroup frame' }).click()
  await expect(page.locator('.kind-frame')).toHaveCount(0)
  await expect(page.locator('.kind-note')).toHaveCount(3)
})
