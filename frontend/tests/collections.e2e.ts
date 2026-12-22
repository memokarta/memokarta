import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'
import { button, login, newSpace, rpc } from './helpers'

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
  await button(page, 'Create read-only link').click()

  const visitor = await browser.newPage()
  const url = await page.getByLabel('Copy value').inputValue()

  await visitor.goto(url)
  await expect(visitor.locator('.kind-collection')).toContainText('Catalog')
  await expect(visitor.locator('.collection-preview')).toHaveCount(0)
  await expect(visitor.locator('.collection-count')).toHaveCount(0)
  await visitor.close()
})
