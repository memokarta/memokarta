import { create } from '@bufbuild/protobuf'
import { expect, test } from 'vitest'
import { BoardSchema, CollectionViewSchema, ItemSchema, PlacementSchema } from '@/gen/mind/v1/board_pb'
import { filterItems } from './filters'
import { filterGroups, mediaKind, movedGroupContents } from './group'
import { newView, planViews } from './views'

const english = (text: string) => text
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
    english,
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
    english,
  )
  const changed = await planViews(
    board,
    [group],
    items.slice(1),
    english,
  )

  expect(same).toEqual({place: [], remove: []})
  expect(changed.place.map(p => p.id)).toEqual([group.id, cards[0].id])
  expect(changed.remove).toEqual([cards[1].id])

  const renamed = await planViews(
    board,
    [{ ...group, collectionView: { ...group.collectionView!, name: 'Night' } }],
    items,
    english,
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
    english,
  )
  const destination = await planViews(
    original,
    [root],
    items,
    english,
  )
  const board = {
    ...original,
    placements: [...destination.place, ...sibling.place],
  }
  const change = await planViews(
    board,
    [destination.place[0], sibling.place[0]],
    items,
    english,
    root.id,
  )

  expect(change.place.map((p) => p.id)).toEqual(
    destination.place.map((p) => p.id),
  )
  expect(change.remove).toEqual([])
})

test('tabbed frames get valid tabs and keep them when rearranged', async () => {
  const panel = create(ItemSchema, { id: 'panel', kind: 'tab_view' })
  const first = await planViews(
    original,
    [root],
    [panel],
    english,
  )
  const [group, child] = first.place

  expect(child.width).toBeGreaterThanOrEqual(240)
  expect(child.height).toBeGreaterThanOrEqual(132)
  expect(child.tabs.map((tab) => tab.label)).toEqual(['Tab 1', 'Tab 2'])

  const cards = child.tabs.map((tab) =>
    create(PlacementSchema, {
      id: tab.id,
      groupId: child.id,
      tabId: tab.id,
      x: child.x + 16,
      y: child.y + 64,
      width: 100,
      height: 40,
    }),
  )
  const populated = { ...original, placements: [...first.place, ...cards] }
  const dragged = [child, ...cards].map((p) => ({ ...p, x: p.x + 120 }))
  const snapped = movedGroupContents(
    populated,
    [child],
    new Map(dragged.map((p) => [p.id, p])),
  )

  expect(snapped).toEqual(cards)

  const refreshed = await planViews(
    populated,
    [group],
    [panel],
    english,
    group.id,
  )

  expect(refreshed.place[0].x).toBe(group.x)

  const next = await planViews(
    populated,
    [{ ...group, x: 1200, collectionLayout: 'masonry' }],
    [panel],
    english,
    group.id,
  )

  const [, moved, ...contents] = next.place

  expect(moved.tabs).toEqual(child.tabs)
  expect(contents).toEqual(
    cards.map((card) => ({ ...card, x: moved.x + 16, y: moved.y + 64 })),
  )
})

test('refresh keeps explicit layer and automatic height settings', async () => {
  const member = create(PlacementSchema, {
    id: 'note',
    itemId: items[0].id,
    groupId: root.id,
    layer: 3,
    height: 480,
    autoHeight: true,
  })
  const change = await planViews(
    { ...original, placements: [root, member] },
    [root],
    items,
    english,
  )

  expect(change.place.find((p) => p.id === member.id)).toMatchObject({
    layer: 3,
    height: 480,
    autoHeight: true,
  })
})

test('a tag match on the host board cannot create a self-reference', async () => {
  const host = create(ItemSchema, { id: 'host', kind: 'board' })
  const other = create(ItemSchema, { id: 'other', kind: 'board' })
  const change = await planViews(
    { ...original, board: host },
    [root],
    [host, other],
    english,
  )

  expect(change.place.map((p) => p.itemId)).toEqual([root.itemId, other.id])
})

test('moved items require an existing board reference', async () => {
  const moved = { ...items[0], workspaceId: 'other' }
  const linked = { ...items[1], workspaceId: 'other' }
  const local = { ...items[2], workspaceId: 'here' }
  const reference = create(PlacementSchema, { id: 'existing', itemId: linked.id })
  const change = await planViews(
    { ...original, workspaceId: 'here', placements: [root, reference] },
    [root],
    [moved, linked, local],
    english,
  )

  expect(change.place.map((p) => p.itemId)).toEqual([
    root.itemId,
    local.id,
    linked.id,
  ])
})

test('frame contents follow their member and disappear with it', () => {
  const frame = create(PlacementSchema, {
    id: 'frame',
    itemId: 'item',
    groupId: root.id,
    width: 211,
    height: 150,
  })
  const note = create(PlacementSchema, { id: 'note', groupId: frame.id, x: 10 })
  const board = { ...original, placements: [root, note, frame] }
  const filtered = filterGroups(board, [{ group: root.id, ids: new Set() }])
  const contents = movedGroupContents(board, [{ ...frame, x: 100 }])

  expect(filtered.placements.map((p) => p.id)).toEqual([root.id])
  expect(contents).toEqual([{ ...note, x: 110 }])
})

test('arranging inside a frame ignores its own parent as an obstacle', async () => {
  const parent = create(PlacementSchema, { id: 'frame', width: 1200, height: 900 })
  const group = { ...root, groupId: parent.id }
  const change = await planViews(
    { ...original, placements: [parent, group] },
    [group],
    items,
    english,
  )

  expect(change.place[0]).toMatchObject({ x: root.x, groupId: parent.id })
})

test('video classification follows the asset type across title edits', () => {
  const clip = create(ItemSchema, {
    kind: 'file',
    content: { title: 'Demo', properties: { mediaType: 'video/webm' } },
  })
  const file = create(ItemSchema, {
    kind: 'file',
    content: { title: 'Demo.webm' },
  })

  expect(mediaKind(clip)).toBe('video')
  expect(mediaKind(file)).toBe('card')
})
