import type { Locator, Page } from '@playwright/test'
import {
  button,
  expect,
  login,
  newSpace,
  rpc,
  settledViewport,
  test,
} from './helpers'

async function dragTool(
  page: Page,
  tool: Locator,
  point: { x: number; y: number },
) {
  await tool.hover()
  await page.mouse.down()
  await page.mouse.move(
    point.x,
    point.y,
    { steps: 10 },
  )

  const preview = page.locator('.tool-preview')

  await expect(preview).toBeVisible()

  const box = (await preview.boundingBox())!

  await page.mouse.up()
  await expect(preview).toHaveCount(0)

  return box
}

test('place tools on a zoomed board and keep cards inside their frame', async ({
  page,
}) => {
  await login(page)
  await newSpace(page)
  await button(page, 'Zoom out').click()
  await expect(button(page, 'Reset zoom')).toHaveText('83%')
  await settledViewport(page)
  await button(page, 'More tools').click()

  const frame = page.getByRole('menuitem', { name: 'Frame', exact: true })
  const point = { x: 355, y: 272 }
  const nodes = page.locator('.react-flow__node-card')
  const target = await dragTool(
    page,
    frame,
    point,
  )

  await page.getByLabel('Name', { exact: true }).fill('Reference')
  await page.getByLabel('Name', { exact: true }).press('Enter')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(nodes).toHaveCount(1)
  await expect.poll(() => nodes.boundingBox()).toEqual(target)

  const preview = await dragTool(
    page,
    button(page, 'Note'),
    point,
  )
  const note = nodes.filter({ has: page.locator('.kind-note') })
  const text = page.getByLabel('Card text')

  await expect(text).toBeFocused()
  await text.fill('Inside frame')
  await text.press('Escape')
  await expect.poll(() => note.boundingBox()).toEqual(preview)

  const id = new URL(page.url()).pathname
    .split('/')
    .pop()
  const { board } = await rpc(
    page,
    'BoardService/GetBoard',
    { id },
  )
  const container = board.placements.find(
    (p: { layer: number }) => p.layer === -1,
  )
  const child = board.placements.find((p: { groupId: string }) => p.groupId)

  expect(child.groupId).toBe(container.id)
  expect(child.x % 12).toBe(0)
  expect(child.y % 12).toBe(0)
  await button(page, 'Undo').click()
  await expect(note).toHaveCount(0)
  await button(page, 'Redo').click()
  await expect.poll(() => note.boundingBox()).toEqual(preview)
})

test('cancel a tool drag and choose a file from a placed upload tile', async ({
  page,
}) => {
  await login(page)
  await newSpace(page)
  await button(page, 'Document').hover()
  await page.mouse.down()
  await page.mouse.move(260, 182)
  await expect(page.locator('.tool-preview')).toBeVisible()
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expect(page.locator('.tool-preview')).toHaveCount(0)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await button(page, 'Note').dragTo(button(page, 'Text'))
  await button(page, 'More tools').click()
  await page.getByRole('menuitem', { name: 'Snap to grid' }).click()

  let pickers = 0

  page.on('filechooser', () => pickers++)

  const point = { x: 929, y: 233 }

  await dragTool(
    page,
    button(page, 'Upload image or file'),
    point,
  )
  await expect(button(page, 'Choose a file')).toBeVisible()
  expect(pickers).toBe(0)

  const picker = page.waitForEvent('filechooser')

  await button(page, 'Choose a file').click()
  await (await picker).setFiles({
    name: 'references.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('Reference links'),
  })

  const nodes = page.locator('.react-flow__node-card')

  await expect(nodes).toHaveCount(1)
  await expect(nodes).toContainText('references.txt')

  const box = (await nodes.boundingBox())!

  expect(box.x + box.width / 2).toBeCloseTo(point.x)
  expect(box.y + box.height / 2).toBeCloseTo(point.y)
})
