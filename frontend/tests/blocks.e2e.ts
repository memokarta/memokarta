import { randomUUID } from 'node:crypto'
import { button, expect, login, newSpace, rpc, test } from './helpers'

test('block faces, sources, edge ports and fit work together', async ({
  page,
}) => {
  await login(page)
  await newSpace(page)

  const boardId = new URL(page.url()).pathname
    .split('/')
    .pop()!
  const { board } = await rpc(
    page,
    'BoardService/GetBoard',
    { id: boardId },
  )
  const origin = new URL(page.url()).origin
  const image = await page.screenshot({
    clip: { x: 0, y: 0, width: 150, height: 300 },
  })
  const asset = await page.request.post(
    origin + '/files/' + board.workspaceId + '?name=screen.png',
    { data: image, headers: { Origin: origin } },
  )
  const assetId = (await asset.json()).id
  const compact = {
    properties: { display: 'compact', source_label: 'Guide' },
    fields: [
      { name: 'Edition', kind: 'badge', value: 'Second', tone: 'blue' },
      { name: 'Reference', kind: 'code', value: 'shelf/4' },
      {
        name: 'Availability',
        kind: 'status',
        value: 'Verified',
        tone: 'green',
      },
      { name: 'Tests', kind: 'link', value: 'https://example.org/test' },
    ],
    composition: ['Edition', 'Reference', 'Availability'],
  }
  const main = randomUUID()
  const cards = [
    {
      id: main,
      kind: 'record',
      content: {
        title: 'Update',
        ...compact,
        url: 'https://example.org',
      },
    },
    {
      id: randomUUID(),
      kind: 'record',
      content: { title: 'Read', ...compact },
    },
    {
      id: randomUUID(),
      kind: 'image',
      assetId,
      content: { title: 'Cover', properties: { display: 'cover' } },
    },
    {
      id: randomUUID(),
      kind: 'image',
      assetId,
      content: {
        title: 'Preview',
        fields: compact.fields.slice(0, 3),
        properties: {
          display: 'preview',
          image_position: '40%',
          item_id: main,
        },
      },
    },
    {
      id: randomUUID(),
      kind: 'bookmark',
      content: {
        title: 'Current',
        properties: {
          display: 'destination',
          board_id: boardId,
          active: 'true',
        },
      },
    },
  ]
  const boxes = [
    [0, 0, 310, 130],
    [0, 940, 310, 130],
    [410, 200, 220, 500],
    [740, 330, 330, 190],
    [420, 40, 160, 40],
  ]
  const place = cards.map(({ id }, index) => {
    const [x, y, width, height] = boxes[index]

    return { id: randomUUID(), itemId: id, x, y, width, height }
  })
  const outward = {
    id: randomUUID(),
    source: place[2].id,
    sourceOffset: 0.3,
    target: place[3].id,
    label: 'Next',
  }
  const connect = [0, 1].map((index) => ({
    id: randomUUID(),
    source: place[index].id,
    target: place[2].id,
    semantic: true,
  }))

  await rpc(
    page,
    'BoardService/ApplyChanges',
    {
      boardId,
      operationId: randomUUID(),
      create: cards,
      place,
      connect: [...connect, outward],
    },
  )
  await page.reload()

  const phone = page.locator('.block-cover img')
  const preview = page.locator('.block-overview img')
  const nodes = page.locator('.react-flow__node-card')
  const first = nodes.filter({ hasText: 'Update' })
  const last = nodes.filter({ hasText: 'Read' })

  await expect(phone).toHaveCSS('object-fit', 'cover')
  await expect(preview).toHaveCSS('object-position', '50% 40%')
  await expect(preview).toHaveCSS('object-fit', 'cover')
  await expect(page.locator('[data-display=destination]')).toHaveCSS(
    'padding-left',
    '0px',
  )
  await expect(page.locator('.block-destination')).toHaveAttribute(
    'aria-current',
    'page',
  )

  async function clearOfControls() {
    const top = (await first.boundingBox())!
    const bottom = (await last.boundingBox())!

    return (
      top.y >= 80 &&
      bottom.y + bottom.height <= page.viewportSize()!.height - 98
    )
  }

  await expect.poll(clearOfControls).toBe(true)
  await button(page, 'Zoom in').click()
  await expect.poll(clearOfControls).toBe(false)
  await button(page, 'Fit board').click()
  await expect.poll(clearOfControls).toBe(true)

  const ports = nodes.filter({ has: phone }).locator('.edge-port')

  await expect(ports).toHaveCount(3)
  expect(
    await ports.evaluateAll((elements) =>
      elements.map((entry) => (entry as HTMLElement).style.top).sort(),
    ),
  ).toEqual(['25%', '30%', '75%'])
  await phone.hover()

  const cover = page.locator('.block-cover')

  await expect(cover).toHaveCSS('outline-style', 'solid')
  await expect(cover).toHaveCSS('overflow', 'hidden')
  await expect(page.locator('.card-face').filter({ has: cover })).toHaveCSS('overflow', 'visible')
  await expect(page.locator('.connected-edge')).toHaveCount(3)
  await page.mouse.move(20, 200)
  await first.focus()
  await expect(page.locator('.connected-edge')).toHaveCount(1)
  await rpc(
    page,
    'BoardService/ApplyChanges',
    {
      boardId,
      operationId: randomUUID(),
      connect: [
        { ...outward, sourceOffset: 0.01 },
        { ...connect[0], targetOffset: 1 },
      ],
    },
  )

  const topPort = ports.and(page.locator('.source'))
  const start = page.locator(`[data-id="${outward.id}"] .react-flow__edge-path`)

  await expect.poll(async () => {
    const bounds = (await phone.boundingBox())!
    const point = (await topPort.boundingBox())!
    const center = point.y + point.height / 2

    return Math.abs(center - bounds.y - (28 * bounds.width / 220)) < 1
  }).toBe(true)
  await expect(start).toHaveAttribute('d', /^M631,260 /)

  const current = await rpc(
    page,
    'BoardService/GetBoard',
    { id: boardId },
  )

  expect(current.board.connections.find(
    (edge: { id: string }) => edge.id === outward.id,
  ).sourceOffset).toBe(0.01)
  await page.locator('.block-action').click()

  const summary = page.locator('.block-summary-details')

  await expect(summary).toContainText('Second')
  await expect(summary).toContainText('shelf/4')
  await expect(summary).toContainText('Verified')
  await expect(summary.getByRole('link', { name: 'Guide' })).toHaveAttribute(
    'href',
    'https://example.org/',
  )
  await expect(summary.getByRole('link', { name: 'Tests' })).toHaveAttribute(
    'href',
    'https://example.org/test',
  )
})

test('create, edit and reorder list rows and columns without a placement dialog', async ({
  page,
}) => {
  await login(page)
  await newSpace(page)

  async function place(kind: string) {
    await button(page, 'More tools').click()
    await page.getByRole('menuitem', { name: kind, exact: true }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)

    if (kind !== 'Navigation') {
      await page.getByLabel('Name', { exact: true }).press('Escape')
    }

    await button(page, 'Details').click()
  }

  async function save() {
    await button(page, 'Save details').click()
    await expect(page.getByText('Details saved').first()).toBeVisible()
    await button(page, 'Close').click()
  }

  const sheet = page.getByRole('dialog')
  const add = sheet.getByRole('button', { name: 'Add a row' })

  await place('List')
  await add.click()
  await sheet.getByLabel('Row label').fill('Guide')
  await sheet.getByLabel('Web link').fill('https://example.org/guide')
  await add.click()
  await sheet.getByLabel('Row label').last().fill('Read this first')
  await button(page, 'Move up').last().click()
  await save()
  await expect(page.locator('.kind-list li')).toHaveText(['Read this first', 'Guide'])
  await place('Columns')
  await sheet.getByRole('button', { name: 'Add a column' }).click()
  await sheet.getByLabel('Column heading').fill('Sources')
  await add.click()
  await sheet.getByLabel('Row label').fill('Design')
  await sheet.getByRole('button', { name: 'Add a column' }).click()
  await sheet.getByLabel('Column heading').last().fill('Decisions')
  await add.click()
  await sheet.getByLabel('Row label').last().fill('Release on Friday')
  await save()
  await expect(page.locator('.kind-columns li')).toHaveText(['Design', 'Release on Friday'])
  await place('Navigation')
  await sheet.getByRole('button', { name: 'Add a tab' }).click()
  await page.getByRole('button', { name: 'Home Board' }).click()
  await page.getByLabel('Tab name').fill('Workspace')
  await save()
  await page.reload()
  await expect(page.locator('.block-tabs [aria-current]')).toHaveText('Workspace')
  await expect(page.locator('.kind-list li')).toHaveCount(2)
  await expect(page.locator('.kind-columns section')).toHaveCount(2)
})

test('drop a toolbar card into a local tab, rename the tab and drag the card back out', async ({
  page,
}) => {
  await login(page)
  await newSpace(page)
  await button(page, 'More tools').click()
  await page.getByRole('menuitem', { name: 'Tabbed frame' }).click()

  const area = page.getByRole('tabpanel', { name: 'Tab 1' })
  const rect = (await area.boundingBox())!

  await button(page, 'Note').hover()
  await page.mouse.down()
  await page.mouse.move(
    rect.x + rect.width * 0.4,
    rect.y + rect.height / 2,
    { steps: 8 },
  )
  await page.mouse.up()

  const body = page.getByLabel('Card text')
  const note = page.locator('.kind-note')
  const first = page.getByRole('tab', { name: 'Tab 1' })
  const second = page.getByRole('tab', { name: 'Tab 2' })

  await body.fill('My first note')
  await body.blur()
  await second.click()
  await expect(note).toHaveCount(0)
  await first.dblclick()
  await page.getByLabel('Tab name').fill('Review')
  await page.getByLabel('Tab name').press('Enter')
  await expect(note).toHaveText('My first note')
  await expect(page.getByRole('tabpanel', { name: 'Review' })).toBeVisible()
  await button(page, 'Tab options').click()
  await page.getByRole('menuitem', { name: 'Remove tab' }).click()
  await expect(page.getByRole('alert')).toContainText('Move cards out')
  const moved = page.waitForResponse('**/mind.v1.BoardService/ApplyChanges')

  await note.hover()
  await page.mouse.down()
  await page.mouse.move(
    158,
    368,
    { steps: 9 },
  )
  await page.mouse.up()
  expect((await moved).ok()).toBe(true)
  await second.click()
  await expect(note).toBeVisible()
  await page.reload()
  await second.click()
  await expect(note).toHaveText('My first note')
})

test('double-clicking a linked title or cover keeps the inspector open and preserves the board view', async ({
  page,
}) => {
  await login(page)
  await newSpace(page)

  const boardId = new URL(page.url()).pathname.split('/').pop()!
  const { board } = await rpc(
    page,
    'BoardService/GetBoard',
    { id: boardId },
  )
  const origin = new URL(page.url()).origin
  const image = await page.screenshot({
    clip: { x: 0, y: 0, width: 150, height: 300 },
  })
  const asset = await page.request.post(
    origin + '/files/' + board.workspaceId + '?name=cover.png',
    { data: image, headers: { Origin: origin } },
  )
  const frame = randomUUID()
  const card = randomUUID()
  const cover = randomUUID()
  // The frame deliberately sorts last among equal-layer placements.
  const positions = [randomUUID(), randomUUID(), randomUUID()].sort()
  const { version } = await rpc(
    page,
    'BoardService/ApplyChanges',
    {
      boardId,
      operationId: randomUUID(),
      create: [
        { id: frame, kind: 'frame', content: { title: 'Overview' } },
        {
          id: card,
          kind: 'record',
          content: { title: 'Guide', properties: { display: 'compact' } },
        },
        {
          id: cover,
          kind: 'image',
          assetId: (await asset.json()).id,
          content: { title: 'Landscape', properties: { display: 'cover' } },
        },
      ],
      place: [
        { id: positions[2], itemId: frame, x: 0, y: 0, width: 1200, height: 640 },
        { id: positions[0], itemId: card, x: 85, y: 120, width: 260, height: 120 },
        { id: positions[1], itemId: cover, x: 90, y: 310, width: 160, height: 280 },
      ],
    },
  )

  await rpc(
    page,
    'BoardService/UpdateItem',
    {
      id: boardId,
      version,
      content: { title: 'Home', properties: { start_frame_id: frame } },
    },
  )
  await page.reload()
  await expect(page).toHaveURL(new RegExp('frame=' + frame))

  const viewport = page.locator('.react-flow__viewport')
  const root = (await page.locator('.react-flow').elementHandle())!
  const title = page.locator('.block-title')
  const transform = () => viewport.evaluate((view) => view.style.transform)

  await title.hover()
  const before = await transform()

  await page.mouse.wheel(120, 45)
  await expect.poll(transform).not.toBe(before)

  const panned = await transform()
  const initialUrl = page.url()
  const reloads: string[] = []

  page.on('request', (request) => {
    if (request.isNavigationRequest() || request.url().endsWith('/GetBoard')) {
      reloads.push(request.url())
    }
  })

  for (const [selector, item] of [
    ['.block-title', card],
    ['.block-cover', cover],
    ['.kind-record', card],
  ]) {
    await page.locator(selector).dblclick({ delay: 50 })
    await expect(button(page, 'Notes')).toBeVisible()
    await expect(page).toHaveURL(initialUrl + '&item=' + item)
    await page.mouse.click(10, 300)
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page).toHaveURL(initialUrl)
    expect(await transform()).toBe(panned)
    expect(await root.evaluate((node) => node.isConnected)).toBe(true)
  }

  expect(reloads).toEqual([])
})

test('render inline and block markdown on canvas cards and in the inspector', async ({
  page,
}) => {
  await login(page)
  await newSpace(page)

  const boardId = new URL(page.url()).pathname.split('/').pop()!
  const cardId = randomUUID()

  await rpc(page, 'BoardService/ApplyChanges', {
    boardId,
    operationId: randomUUID(),
    create: [
      {
        kind: 'record',
        id: cardId,
        content: {
          title: 'Search Index',
          text: [
            '- **Source:** table `viewed_courses` ([PRD-110](https://example.org/PRD-110))',
            '- Up to **5 parallel `GET`** requests with <kbd>Esc</kbd>',
            '',
            '| Metric | Target |',
            '| --- | --- |',
            '| p95 | 120ms |',
          ].join('\n'),
          fields: [
            {
              name: 'Status',
              kind: 'status',
              value: 'Needs reindex',
              tone: 'red',
            },
          ],
        },
      },
    ],
    place: [
      {
        id: randomUUID(),
        itemId: cardId,
        x: 120,
        y: 120,
        width: 340,
        height: 200,
        autoHeight: true,
      },
    ],
  })

  await page.reload()

  const card = page.locator('.kind-record')

  await expect(card.locator('.md-content ul li')).toHaveCount(2)
  await expect(card.locator('strong')).toHaveText([
    'Source:',
    '5 parallel GET',
  ])
  await expect(card.locator('code.md-code')).toHaveText([
    'viewed_courses',
    'GET',
  ])
  await expect(card.locator('a.md-link')).toHaveText('PRD-110')
  await expect(card.locator('a.md-link')).toHaveAttribute(
    'href',
    'https://example.org/PRD-110',
  )
  await expect(card.locator('kbd')).toHaveText('Esc')
  await expect(card.locator('table th')).toHaveText(['Metric', 'Target'])
  await expect(card.locator('table td')).toHaveText(['p95', '120ms'])
  await expect(card).not.toContainText('**Source:**')

  await card.locator('.block-title').click()

  const prose = page.locator('.card-prose')

  await expect(prose.locator('strong')).toHaveText([
    'Source:',
    '5 parallel GET',
  ])
  await expect(prose.locator('code.md-code')).toHaveText([
    'viewed_courses',
    'GET',
  ])
  await expect(prose.locator('a.md-link')).toHaveAttribute(
    'href',
    'https://example.org/PRD-110',
  )

  await button(page, 'Edit').click()
  await expect(page.getByLabel('Card text')).toBeVisible()
  await button(page, 'Preview').click()
  await expect(prose).toBeVisible()
})

test('Brief opens the linked document in the current app without reloading', async ({ page }) => {
  await login(page)
  await newSpace(page)

  const board = new URL(page.url())
  const boardId = board.pathname.split('/').pop()!
  const record = randomUUID()
  const brief = randomUUID()
  const placement = randomUUID()
  const url = board.origin + board.pathname + '?item=' + brief

  await rpc(
    page,
    'BoardService/ApplyChanges',
    {
      boardId,
      operationId: randomUUID(),
      create: [
        { id: brief, kind: 'document', content: { title: 'Original brief' } },
        {
          id: record,
          kind: 'record',
          content: {
            title: 'Cleanup',
            fields: [
              { name: 'Brief', kind: 'link', value: url },
              { name: 'Repo', kind: 'link', value: 'https://example.org/repo' },
            ],
          },
        },
      ],
      place: [
        { id: randomUUID(), itemId: record, x: 0, y: 0, width: 360, height: 160 },
        { id: placement, itemId: brief, x: 500, y: 0, width: 360, height: 160 },
      ],
    },
  )
  await rpc(
    page,
    'BoardService/ApplyChanges',
    { boardId, operationId: randomUUID(), remove: [placement] },
  )
  await page.reload()

  const card = page.locator('.kind-record')

  await expect(card.getByRole('link', { name: 'Repo' })).toHaveAttribute(
    'target',
    '_blank',
  )
  await card.locator('.block-title').click()

  const inspector = page.locator('.block-summary-details')
  const start = await page.evaluate(() => performance.timeOrigin)

  await inspector.getByRole('link', { name: 'Brief' }).click()
  await expect(page).toHaveURL(url)
  await expect(page.getByLabel('Document title')).toHaveValue('Original brief')
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(start)
  expect(page.context().pages()).toHaveLength(1)

  await page.goBack()
  await expect(page).toHaveURL(new RegExp('item=' + record))
})
