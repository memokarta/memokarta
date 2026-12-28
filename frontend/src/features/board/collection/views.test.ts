import { create } from '@bufbuild/protobuf'
import { expect, test } from 'vitest'
import { BoardSchema, CollectionViewSchema, ItemSchema, PlacementSchema } from '@/gen/mind/v1/board_pb'
import { filterItems } from './filters'
import { newView, planViews } from './views'

const items = ['Garden', 'Alley', 'Park'].map((title, index) =>
  create(ItemSchema, {
    id: title,
    kind: 'note',
    content: {
      title,
      tags: index === 1 ? ['bright'] : ['dark'],
      properties: { style: 'low-poly' },
      fields: [{ name: 'Progress', kind: 'status', value: 'Done' }],
    },
  }),
)
const root = create(PlacementSchema, {
  id: 'root',
  itemId: 'references',
  collectionLayout: 'cloud',
  width: 900,
  height: 600,
})
const original = create(BoardSchema, {
  items,
  placements: [root],
})
const view = create(PlacementSchema, {
  ...newView(original, root.itemId, root),
  collectionView: create(CollectionViewSchema, { name: 'Dark', tags: ['dark'] }),
})

test('filters combine search terms, fields, tags and type', () => {
  const matches = filterItems(items, {
    search: 'low poly garden',
    tags: ['style:low-poly', 'dark'],
    media: 'card',
    status: 'Done',
  })

  expect(matches).toEqual([items[0]])
})

test('a view places references, keeps stable IDs and updates only its members', async () => {
  const first = await planViews(
    original,
    [view],
    items,
  )
  const [group, ...cards] = first.place
  const board = { ...original, placements: [root, ...first.place] }

  expect(group.x).toBeGreaterThan(root.x + root.width)
  expect(cards.map(card => card.itemId).sort()).toEqual(['Garden', 'Park'])
  expect(cards.every(card => card.groupId === group.id)).toBe(true)

  const same = await planViews(
    board,
    [group],
    items,
  )
  const changed = await planViews(
    board,
    [group],
    items.slice(1),
  )

  expect(same).toEqual({place: [], remove: []})
  expect(changed.place.map(p => p.id)).toEqual([group.id, cards[0].id])
  expect(changed.remove).toEqual([cards[1].id])

  const renamed = await planViews(
    board,
    [{ ...group, collectionView: { ...group.collectionView!, name: 'Night' } }],
    items,
    group.id,
  )

  expect(renamed.place.map(p => p.id)).toEqual([group.id])
  expect(renamed.remove).toEqual([])
})

test('a drop only forces layout in the destination view', async () => {
  const sibling = await planViews(
    original,
    [view],
    items,
  )
  const destination = await planViews(
    original,
    [root],
    items,
  )
  const board = {
    ...original,
    placements: [...destination.place, ...sibling.place],
  }
  const change = await planViews(
    board,
    [destination.place[0], sibling.place[0]],
    items,
    root.id,
  )

  expect(change.place.map((p) => p.id)).toEqual(
    destination.place.map((p) => p.id),
  )
  expect(change.remove).toEqual([])
})
