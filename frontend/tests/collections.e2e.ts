import { randomUUID } from 'node:crypto'
import { button, expect, login, newSpace, rpc, test } from './helpers'

test('show four preview rows and filter a collection locally', async ({
  page,
  browser,
}) => {
  await login(page)
  await newSpace(page)

  const boardId = new URL(page.url()).pathname
    .split('/')
    .pop()
  const notes = Array.from({ length: 6 }, (_, index) => ({
    id: randomUUID(),
    kind: 'note',
    content: {
      title: 'Method ' + index,
      color: 'lemon',
      text: index === 3 ? 'Fetch profile' : 'Get data',
      fields: [
        {
          name: 'Progress',
          kind: 'status',
          value: index % 2 ? 'Ready' : 'Draft',
        },
      ],
    },
  }))
  const list = {
    id: randomUUID(),
    kind: 'collection',
    content: { title: 'Catalog', color: 'lime' },
    collectionItemIds: notes.map((note) => note.id),
  }
  const create = [...notes, list]
  let fullQueries = 0

  page.on('request', (request) => {
    if (request.url().endsWith('/GetCollection')) fullQueries++
  })
  await rpc(
    page,
    'BoardService/ApplyChanges',
    {
      boardId,
      operationId: randomUUID(),
      create,
      place: create.map((entry, index) => ({
        id: randomUUID(),
        itemId: entry.id,
        x: index === 6 ? 720 : 60 + (index % 3) * 195,
        y: index === 6 ? 200 : 180 + Math.floor(index / 3) * 190,
        width: index === 6 ? 284 : 170,
        height: 170,
      })),
    },
  )

  const card = page.locator('.kind-collection')

  await expect(card.locator('.collection-count')).toHaveText('6')
  await expect(card.locator('li')).toHaveCount(4)
  expect(fullQueries).toBe(0)
  await button(page, 'Open collection').click()

  const rows = page.locator('.collection-table tbody tr')

  await expect(rows).toHaveCount(6)
  await page.getByLabel('Status', { exact: true }).selectOption('Ready')
  await expect(rows).toHaveCount(3)
  await page.getByLabel('Search collection').fill('PROFILE')
  await expect(rows).toHaveCount(1)
  await expect(rows).toContainText('Method 3')
  await page.getByLabel('Status', { exact: true }).selectOption('Draft')
  await button(page, 'Clear filters').click()
  await expect(rows).toHaveCount(6)
  expect(fullQueries).toBe(1)
  await button(page, 'Close').click()

  await button(page, 'Share').click()
  await page.getByRole('switch', { name: 'Anyone with the link' }).click()

  const visitor = await browser.newPage()
  const url = await page.getByLabel('Copy value').inputValue()

  await visitor.goto(url)
  await expect(visitor.locator('.kind-collection')).toContainText('Catalog')
  await expect(visitor.locator('.collection-preview')).toHaveCount(0)
  await expect(visitor.locator('.collection-count')).toHaveCount(0)
  await visitor.close()
})

test('pack, filter and edit native collection placements', async ({
  page,
}) => {
  await login(page)
  await newSpace(page)

  const boardId = new URL(page.url()).pathname
    .split('/')
    .pop()
  const cards = Array.from({ length: 10 }, (_, index) => ({
    id: randomUUID(),
    kind: 'note',
    content: {
      title: 'Scene ' + index,
      text: 'Corridor',
      properties: { style: index % 2 ? 'brutalism' : 'minimal' },
      tags: index % 2 ? ['dark', 'interior'] : ['light'],
    },
  }))
  const id = randomUUID()

  await rpc(
    page,
    'BoardService/ApplyChanges',
    {
      boardId,
      operationId: randomUUID(),
      create: [
        ...cards,
        {
          id,
          kind: 'collection',
          content: { title: 'References' },
          collectionItemIds: cards.map((card) => card.id),
        },
      ],
      place: [
        { id: randomUUID(), itemId: id, x: 100, y: 100, width: 284, height: 170 },
        ...cards.map((card, index) => ({
          id: randomUUID(),
          itemId: card.id,
          x: 420 + (index % 5) * 200,
          y: 100 + Math.floor(index / 5) * 200,
          width: 180,
          height: 160,
        })),
      ],
    },
  )
  await button(page, 'Arrange as cloud').click()

  const tiles = page.locator('.react-flow__node [data-member]')
  const search = page.getByRole('searchbox', { name: 'Search collection' })

  await expect(tiles).toHaveCount(10)
  await expect(page.locator('.item-sheet')).toHaveCount(0)
  await expect(tiles.first()).toBeInViewport()
  await page.reload()
  await expect(tiles.first()).toBeInViewport()
  const saved = () => rpc(
    page,
    'BoardService/GetBoard',
    { id: boardId },
  )
  const original = (await saved()).board.placements
  const viewport = page.locator('.react-flow__viewport')
  const transform = () => viewport.evaluate(element => element.style.transform)

  await tiles.first().hover()

  const before = await transform()

  await page.mouse.wheel(0, 170)
  await expect.poll(transform).not.toBe(before)
  await button(page, 'Zoom in').click()
  await button(page, 'Fit collection').click()
  await expect(tiles.first()).toBeInViewport()
  await button(page, 'Filters').click()
  await page.getByLabel('Style', { exact: true }).selectOption('style:brutalism')
  await expect(tiles).toHaveCount(5)
  await button(page, 'Style · brutalism').click()
  await page.getByLabel('Filter by tag').selectOption('dark')
  await expect(tiles).toHaveCount(5)
  await page.keyboard.press('Escape')
  await button(page, 'Search collection').click()
  await search.fill('3 corridor')
  await expect(tiles).toHaveCount(1)
  expect((await saved()).board.placements).toEqual(original)

  await tiles.first().click()
  await expect(page.locator('.react-flow__resize-control')).toHaveCount(0)

  const grip = page.locator('.collection-grip')
  await page.keyboard.press('Escape')
  await grip.hover({ position: { x: 12, y: 12 } })

  const bounds = (await grip.boundingBox())!
  const position = () =>
    grip.evaluate((element) => {
      const node = element.closest('.react-flow__node')!
      const matrix = new DOMMatrix(getComputedStyle(node).transform)

      return { x: matrix.e, y: matrix.f }
    })
  const start = await position()
  const left = Math.round(bounds.x + 12)
  const top = Math.round(bounds.y + 12)

  await page.mouse.down()
  await page.mouse.move(
    left + 40,
    top,
    { steps: 8 },
  )

  await expect.poll(async () => (await position()).x).toBeGreaterThan(start.x)

  const end = await position()
  const moved = page.waitForResponse('**/mind.v1.BoardService/ApplyChanges')

  await page.mouse.up()
  expect((await moved).ok()).toBe(true)

  const translated = (await saved()).board.placements

  for (const prior of original) {
    if (!prior.collectionLayout && !prior.groupId) continue

    const current = translated.find((p: { id: string }) => p.id === prior.id)

    expect(current.x - prior.x).toBeCloseTo(end.x - start.x, 1)
    expect(current.y - prior.y).toBeCloseTo(end.y - start.y, 1)
  }

  await button(page, 'Masonry').click()
  await expect(button(page, 'Masonry')).toHaveAttribute('aria-pressed', 'true')
  await expect(tiles).toHaveCount(1)
  await button(page, 'Clear filters').click()
  await expect(tiles).toHaveCount(10)
  await button(page, 'Cloud').click()
  await expect(button(page, 'Cloud')).toHaveAttribute('aria-pressed', 'true')

  const image = await page.evaluate(() => {
    const canvas = document.createElement('canvas')

    canvas.width = 100
    canvas.height = 150

    return canvas.toDataURL().split(',')[1]
  })

  const discarded = page.waitForResponse('**/files/*/discard')

  await page.getByLabel('Media files').setInputFiles([
    { name: 'good.png', mimeType: 'image/png', buffer: Buffer.from(image, 'base64') },
    { name: 'bad.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('invalid') },
  ])

  const cleanup = await discarded
  const uploads = cleanup.request().postDataJSON()

  expect(cleanup.status()).toBe(204)
  expect(uploads).toHaveLength(2)

  for (const id of uploads) {
    const url = new URL('/files/' + id + '/content', page.url())

    expect((await page.request.get(url.href)).status()).toBe(404)
  }

  await expect(tiles).toHaveCount(10)

  const transfer = await page.evaluateHandle(encoded => {
    const data = new DataTransfer()
    const bytes = Uint8Array.from(atob(encoded), c => c.charCodeAt(0))

    data.items.add(new File(
      [bytes],
      'portrait.png',
      { type: 'image/png' },
    ))

    return data
  }, image)
  const target = await tiles.first().boundingBox()

  await tiles.first().dispatchEvent('drop', {
    dataTransfer: transfer,
    clientX: target!.x + 5,
    clientY: target!.y + 5,
  })
  await expect(tiles).toHaveCount(11)
  await button(page, 'Filters').click()
  await page.getByLabel('Media kind').selectOption('image')
  await expect(tiles).toHaveCount(1)
  await page.keyboard.press('Escape')
  await tiles.first().locator('img').dblclick()
  await expect(button(page, 'Open card')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.cloud-preview')).toHaveCount(0)
  await expect(tiles).toHaveCount(1)
  await page.reload()
  await expect(tiles).toHaveCount(11)
  await expect(tiles.locator('img')).toHaveJSProperty('naturalWidth', 100)

  const portrait = (await tiles.locator('img').boundingBox())!

  expect(portrait.height / portrait.width).toBeCloseTo(1.5, 1)

  const clip = await page.evaluate(async () => {
    const canvas = document.createElement('canvas')
    const stream = canvas.captureStream(10)
    const recorder = new MediaRecorder(stream, { mimeType: 'video/webm' })
    const data = new Promise<Blob>((resolve) => {
      recorder.ondataavailable = (event) => resolve(event.data)
    })

    recorder.start()
    canvas.getContext('2d')!.fillRect(
      0,
      0,
      100,
      100,
    )
    await new Promise((resolve) => setTimeout(resolve, 300))
    recorder.stop()
    stream.getTracks().forEach((track) => track.stop())

    return Array.from(new Uint8Array(await (await data).arrayBuffer()))
  })

  await page.getByLabel('Media files').setInputFiles({
    name: 'study.webm',
    mimeType: 'video/webm',
    buffer: Buffer.from(clip),
  })

  const video = tiles.locator('video')

  await expect(video).toHaveJSProperty('videoWidth', 300)

  const src = await video.getAttribute('src')
  const response = await page.request.get(new URL(src!, page.url()).href, {
    headers: { Range: 'bytes=0-9' },
  })

  expect(response.status()).toBe(206)
  expect(response.headers()['content-type']).toBe('video/webm')
  expect(await response.body()).toHaveLength(10)

  type Position = { id: string; groupId?: string; x: number; y: number; width: number; height: number }
  const positions = async () => {
    const { placements }: { placements: Position[] } = (await saved()).board

    return placements.filter(p => p.groupId)
  }
  const prior = await positions()
  const source = prior.find(p => prior.some(other => p.x === other.x && p.id !== other.id))!
  const destination = prior.find(p => p.x !== source.x)!
  const card = (id: string) => page.locator('[data-id="' + id + '"].react-flow__node')
  const initialTarget = await card(source.id).evaluate(el => el.style.transform)
  const box = (await card(destination.id).boundingBox())!

  await card(source.id).hover()
  await page.mouse.down()
  await page.mouse.move(
    box.x + box.width / 2,
    box.y + box.height * 0.4,
    { steps: 10 },
  )
  await expect(page.locator('.collection-slot')).toBeVisible()
  await expect(card(source.id)).toHaveCSS('transition-duration', '0s')
  await expect(card(destination.id)).toHaveClass(/making-room/)
  await expect(card(destination.id)).toHaveCSS('transition-duration', '0.18s')
  await expect(card(source.id).locator('.card-face')).toHaveCSS('rotate', 'none')
  await expect(card(source.id).locator('.card-face')).toHaveCSS('scale', 'none')

  // Observe the actual release frames, including the first render before
  // the board mutation is visible to React Query.
  const release = await card(source.id).evaluateHandle(node => {
    const targets: string[] = []
    const frames: number[] = []
    const start = performance.now()
    const done = new Promise<void>(resolve => {
      function sample() {
        targets.push(node.style.transform)
        frames.push(node.getBoundingClientRect().x)

        if (performance.now() - start < 350) requestAnimationFrame(sample)
        else resolve()
      }

      sample()
    })

    return { done, frames, targets }
  })

  await page.mouse.up()

  const samples = await release.evaluate(async trace => {
    await trace.done

    return { frames: trace.frames, targets: trace.targets }
  })

  await release.dispose()
  expect(samples.targets).not.toContain(initialTarget)

  const direction = Math.sign(samples.frames.at(-1)! - samples.frames[0])

  for (let i = 1; i < samples.frames.length; i++) {
    const step = samples.frames[i] - samples.frames[i - 1]

    expect(direction * step).toBeGreaterThanOrEqual(-0.5)
  }

  await expect(page.locator('.collection-slot')).toHaveCount(0)
  await expect(card(source.id)).toHaveClass(/at-rest/)
  await expect.poll(async () => (await positions()).find(p => p.id === source.id)?.x).toBe(destination.x)

  const packed = await positions()

  expect(packed).toHaveLength(prior.length)
  expect(packed.find(p => p.id === destination.id)?.y).not.toBe(destination.y)

  for (const [index, a] of packed.entries()) {
    for (const b of packed.slice(index + 1)) {
      expect(a.x + a.width <= b.x || b.x + b.width <= a.x ||
        a.y + a.height <= b.y || b.y + b.height <= a.y).toBe(true)
    }
  }

  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect.poll(() => card(source.id).evaluate(el =>
    parseFloat(getComputedStyle(el).transitionDuration)
  )).toBeLessThan(0.001)
  await button(page, 'Undo').click()
  await expect.poll(positions).toEqual(prior)
  await button(page, 'Redo').click()
  await expect.poll(positions).toEqual(packed)
  await page.reload()
  await expect(tiles).toHaveCount(12)
  expect(await positions()).toEqual(packed)
})

test('place independent filtered views, edit defaults and remove only the view', async ({page}) => {
  await login(page)
  await newSpace(page)

  const boardId = new URL(page.url()).pathname.split('/').pop()
  const id = randomUUID()
  const children = ['Night garden', 'Night street', 'Day garden'].map(title => ({
    id: randomUUID(),
    kind: 'note',
    content: { title, tags: [title.split(' ')[0].toLowerCase()] },
  }))

  await rpc(
    page,
    'BoardService/ApplyChanges',
    {
      boardId,
      operationId: randomUUID(),
      create: [...children, {
        id,
        kind: 'collection',
        collectionItemIds: children.map(child => child.id),
        content: {title:'Studies'},
      }],
      place: [...children, {id}].map((entry,index) => ({
        id: randomUUID(),
        itemId: entry.id,
        width: 280,
        height: 190,
        x: 100 + index * 340,
        y: 120,
      })),
    },
  )
  await button(page, 'Arrange as cloud').click()
  await expect(button(page, 'New view')).toBeVisible()
  await button(page, 'Filters').click()
  await page.getByLabel('Filter by tag').selectOption('night')
  await page.keyboard.press('Escape')
  await button(page, 'Save as view').click()

  const dialog = page.getByRole('dialog')
  const name = dialog.getByLabel('View name')

  await expect(dialog.getByRole('button', {name:'night',exact:true})).toBeVisible()
  await name.fill('After dark')
  await dialog.getByRole('button', {name:'Masonry'}).click()
  await dialog.getByRole('button', { name: 'Add to board' }).click()
  await expect(dialog).toHaveCount(0)

  const views = page.locator('.group-tools')
  const named = views.filter({hasText:'After dark'})

  await expect(views).toHaveCount(2)
  await expect(named.locator('small')).toHaveText('2')
  await expect(views.filter({hasText:'Studies'}).locator('small')).toHaveText('3')
  await page.reload()
  await expect(named.getByRole('button',{name:'Masonry'})).toHaveAttribute('aria-pressed','true')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await button(page, 'Collection views').click()
  await page.getByRole('menuitem', {name:'After dark'}).click()
  await expect(page).toHaveURL(/\?view=/)
  const viewport = page.locator('.react-flow__viewport')
  const transform = () => viewport.evaluate((el) => el.style.transform)
  const fitted = await transform()

  await page.mouse.move(600, 400)
  await page.mouse.down({ button: 'middle' })
  await page.mouse.move(660, 420)
  await page.mouse.up({ button: 'middle' })
  await expect.poll(transform).not.toBe(fitted)

  const panned = await transform()

  await named.getByRole('button', { name: 'Table' }).click()
  await button(page, 'Close').click()
  await expect(page.locator('.item-sheet')).toHaveCount(0)
  expect(await transform()).toBe(panned)

  await named.getByRole('button',{name:'Edit view'}).click()
  await name.fill('Night walks')
  await dialog.getByRole('searchbox').fill('street')
  await dialog.getByRole('button',{name:'Save view'}).click()
  await expect(dialog).toHaveCount(0)
  await expect(views.filter({hasText:'Night walks'}).locator('small')).toHaveText('1')
  await expect(page.locator('[data-member]')).toHaveCount(4)
  await button(page, 'Edit view').click()
  await dialog.getByRole('button',{name:'Remove view'}).click()
  await expect(views).toHaveCount(1)
  await expect(page.locator('[data-member]')).toHaveCount(3)
  await button(page,'Undo').click()
  await expect(views).toHaveCount(2)
})

test('drag an ordinary collection out of a tab', async ({ page }) => {
  await login(page)
  await newSpace(page)
  await button(page, 'More tools').click()
  await page.getByRole('menuitem', { name: 'Tabbed frame' }).click()

  const area = page.getByRole('tabpanel', { name: 'Tab 1' })
  const rect = (await area.boundingBox())!

  await button(page, 'More tools').click()
  await page.getByRole('menuitem', { name: 'Collection', exact: true }).hover()
  await page.mouse.down()
  await page.mouse.move(
    rect.x + rect.width / 2,
    rect.y + rect.height / 2,
    { steps: 8 },
  )
  await page.mouse.up()

  const card = page.locator('.kind-collection')
  const second = page.getByRole('tab', { name: 'Tab 2' })

  await expect(card).toBeVisible()
  await second.click()
  await expect(card).toHaveCount(0)
  await page.getByRole('tab', { name: 'Tab 1' }).click()

  const moved = page.waitForResponse('**/mind.v1.BoardService/ApplyChanges')

  await card.hover()
  await page.mouse.down()
  await page.mouse.move(
    158,
    368,
    { steps: 9 },
  )
  await page.mouse.up()

  expect((await moved).ok()).toBe(true)
  await second.click()
  await expect(card).toBeVisible()
})

for (const kind of ['tab_view', 'frame']) {
  test(`drop a collection member into a sibling ${kind}`, async ({ page }) => {
    await login(page)
    await newSpace(page)

    const boardId = new URL(page.url()).pathname.split('/').pop()
    const panel = randomUUID()
    const note = randomUUID()
    const collection = randomUUID()

    await rpc(
      page,
      'BoardService/ApplyChanges',
      {
        boardId,
        operationId: randomUUID(),
        create: [
          { id: panel, kind, content: { title: 'Panel' } },
          { id: note, kind: 'note', content: { title: 'Member' } },
          {
            id: collection,
            kind: 'collection',
            content: { title: 'References' },
            collectionItemIds: [panel, note],
          },
        ],
        place: [panel, note, collection].map((itemId, index) => ({
          id: itemId === collection ? 'ffffffff-ffff-4fff-bfff-ffffffffffff' : randomUUID(),
          itemId,
          width: 280,
          height: 190,
          x: 100 + index * 340,
          y: 120,
          tabs: kind === 'tab_view' && itemId === panel ? [{ id: 'one', label: 'First' }] : [],
        })),
      },
    )
    await button(page, 'Arrange as cloud').click()

    const frame = page.locator('.kind-' + kind + '[data-member]')
    const area = kind === 'tab_view' ? frame.getByRole('tabpanel') : frame
    const card = page.locator('.kind-note[data-member]')

    await expect(area).toBeInViewport()
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await button(page, 'Fit collection').click()

    if (kind === 'tab_view') await frame.getByRole('tab').click()

    const rect = (await area.boundingBox())!
    const moved = page.waitForResponse('**/mind.v1.BoardService/ApplyChanges')

    await card.hover()
    await page.mouse.down()
    await page.mouse.move(
      rect.x + rect.width / 2,
      rect.y + rect.height / 2,
      { steps: 10 },
    )
    await page.mouse.up()

    expect((await moved).ok()).toBe(true)
    const parentId = await frame.evaluate(
      (el) => el.closest('.react-flow__node')!.getAttribute('data-id')!,
    )

    await expect(card).toHaveAttribute('data-member', parentId)

    const files = await page.evaluateHandle(() => {
      const data = new DataTransfer()

      data.items.add(new File(['sample'], 'document.pdf', { type: 'application/pdf' }))

      return data
    })

    await expect(area).toBeInViewport()

    const box = (await area.boundingBox())!

    await area.dispatchEvent('drop', {
      dataTransfer: files,
      clientX: box.x + box.width / 2,
      clientY: box.y + box.height / 2,
    })
    await expect(page.locator('.kind-file')).toHaveAttribute('data-member', parentId)
  })
}

test('undo and redo a drop together with collection membership', async ({ page }) => {
  await login(page)
  await newSpace(page)
  await page.emulateMedia({ reducedMotion: 'reduce' })

  const boardId = new URL(page.url()).pathname.split('/').pop()
  const collection = randomUUID()
  const note = randomUUID()
  const group = randomUUID()

  await rpc(
    page,
    'BoardService/ApplyChanges',
    {
      boardId,
      operationId: randomUUID(),
      create: [
        { id: collection, kind: 'collection', content: { title: 'Target' } },
        { id: note, kind: 'note', content: { title: 'Dragged' } },
      ],
      place: [
        {
          id: group,
          itemId: collection,
          collectionLayout: 'cloud',
          width: 360,
          height: 220,
          x: 400,
          y: 120,
        },
        { id: randomUUID(), itemId: note, width: 180, height: 140, x: 100, y: 120 },
      ],
    },
  )
  await page.reload()

  const card = page.locator('.kind-note')
  const target = page.locator('.collection-grip')
  const picks = async () => {
    const data = await rpc(
      page,
      'BoardService/GetCollection',
      { id: collection },
    )

    return data.picked ?? []
  }

  await expect(target).toBeInViewport()
  await card.dragTo(target, { steps: 10 })
  await expect.poll(picks).toEqual([note])
  await expect(card).toHaveAttribute('data-member', /.+/)
  await button(page, 'Undo').click()
  await expect.poll(picks).toEqual([])
  await expect(card).not.toHaveAttribute('data-member', /.+/)
  await button(page, 'Redo').click()
  await expect.poll(picks).toEqual([note])
  await expect(card).toHaveAttribute('data-member', /.+/)

  async function renderFiltered() {
    const origin = new URL(page.url()).origin
    const response = await page.request.post(origin + '/files/render/' + boardId, {
      headers: { Origin: origin },
      data: { placements: [group], collection_members: { [group]: [] } },
    })

    expect(response.ok()).toBe(true)

    return response.body()
  }

  const before = await renderFiltered()

  await rpc(
    page,
    'BoardService/UpdateItem',
    { id: note, version: 1, content: { title: 'Hidden title' } },
  )
  expect((await renderFiltered()).equals(before)).toBe(true)
})

test('tag edits refresh membership in an open collection', async ({ page }) => {
  await login(page)
  await newSpace(page)

  const boardId = new URL(page.url()).pathname.split('/').pop()
  const collection = randomUUID()
  const note = randomUUID()

  await rpc(
    page,
    'BoardService/ApplyChanges',
    {
      boardId,
      operationId: randomUUID(),
      create: [
        { id: collection, kind: 'collection', content: { title: 'Art', tags: ['art'] } },
        { id: note, kind: 'note', content: { title: 'Study' } },
      ],
      place: [collection, note].map((itemId, index) => ({
        id: randomUUID(),
        itemId,
        width: 280,
        height: 190,
        x: 100 + index * 340,
        y: 120,
      })),
    },
  )
  await button(page, 'Arrange as cloud').click()

  const count = page.locator('.group-title small')

  await expect(count).toHaveText('0')
  await rpc(
    page,
    'BoardService/UpdateItem',
    { id: note, version: 1, content: { title: 'Study', tags: ['art'] } },
  )
  await expect(count).toHaveText('1')
  await expect(button(page, 'Refresh view')).toBeVisible()
  await rpc(
    page,
    'BoardService/UpdateItem',
    { id: note, version: 2, content: { title: 'Study' } },
  )
  await expect(count).toHaveText('0')
  await expect(button(page, 'Refresh view')).toHaveCount(0)
})
