import { create } from '@bufbuild/protobuf'
import { describe, expect, it } from 'vitest'
import {
  BoardSchema,
  ConnectionSchema,
  ItemSchema,
  PlacementSchema,
  type Item,
  type Placement,
} from '@/gen/mind/v1/board_pb'
import {
  alignPlacements,
  connectedPlacementIds,
  distributePlacements,
  duplicateSelection,
  formatSelectionIds,
  formatSelectionMarkdown,
  pngFilename,
  reorderLayer,
} from './selection'

const t = (en: string) => en

function makeItem(
  id: string,
  kind: string,
  overrides: {
    title?: string
    text?: string
    url?: string
    color?: string
    tags?: string[]
  } = {},
): Item {
  return create(ItemSchema, {
    id,
    kind,
    version: 1,
    content: {
      title: overrides.title ?? '',
      text: overrides.text ?? '',
      url: overrides.url ?? '',
      color: overrides.color ?? 'paper',
      tags: overrides.tags ?? [],
    },
  })
}

function makePlace(
  id: string,
  itemId: string,
  x: number,
  y: number,
  width = 200,
  height = 100,
  extra: Partial<Placement> = {},
): Placement {
  return create(PlacementSchema, {
    id,
    itemId,
    x,
    y,
    width,
    height,
    layer: extra.layer ?? 0,
    groupId: extra.groupId ?? '',
    tabId: extra.tabId ?? '',
    autoHeight: extra.autoHeight ?? false,
  })
}

describe('selection helpers', () => {
  it('orders and deduplicates item IDs visually', () => {
    const places = [
      makePlace('p3', 'item-c', 400, 100),
      makePlace('p1', 'item-a', 100, 10),
      makePlace('p2', 'item-b', 300, 18),
      makePlace('p4', 'item-a', 50, 200),
    ]

    expect(formatSelectionIds([places[0]])).toBe('item-c')
    expect(formatSelectionIds(places)).toBe('item-a\nitem-b\nitem-c')
  })

  it('formats single and multiple cards as readable Markdown', () => {
    const note = makeItem('i1', 'note', {
      title: 'Idea',
      text: 'Ship PNG export',
      tags: ['export', 'ui'],
    })
    const checklist = makeItem('i2', 'checklist', {
      title: 'Steps',
      text: '[x] Render\nCopy to clipboard',
    })
    const items = new Map([
      [note.id, note],
      [checklist.id, checklist],
    ])
    const places = [
      makePlace('p1', 'i1', 0, 0),
      makePlace('p2', 'i2', 300, 0),
    ]

    expect(formatSelectionMarkdown([places[0]], items, t)).toBe(
      '# Idea\n\nShip PNG export\n\n#export #ui',
    )
    expect(formatSelectionMarkdown(places, items, t)).toContain(
      '## Steps\n\n- [x] Render\n- [ ] Copy to clipboard',
    )
    expect(formatSelectionMarkdown(places, items, t)).toContain('\n\n---\n\n')
  })

  it('builds safe PNG filenames for single and multiple selections', () => {
    const board = create(BoardSchema, {
      board: makeItem('b1', 'board', { title: 'Архитектура / v2' }),
    })
    const card = makeItem('i1', 'note', { title: 'Q1: Roadmap?' })
    const items = new Map([[card.id, card]])
    const p1 = makePlace('p1', 'i1', 0, 0)
    const p2 = makePlace('p2', 'i1', 300, 0)

    expect(pngFilename(board, [p1], items, t)).toBe('Q1-Roadmap.png')
    expect(pngFilename(board, [p1, p2], items, t)).toBe(
      'Архитектура-v2-selection.png',
    )
  })

  it('aligns placements and carries grouped children along with containers', () => {
    const frame = makeItem('f1', 'frame')
    const card = makeItem('c1', 'note')
    const other = makeItem('c2', 'note')
    const items = new Map([
      [frame.id, frame],
      [card.id, card],
      [other.id, other],
    ])
    const pf = makePlace('pf', 'f1', 100, 100, 300, 200)
    const pc1 = makePlace('pc1', 'c1', 120, 140, 100, 80, { groupId: 'pf' })
    const pc2 = makePlace('pc2', 'c2', 50, 300, 100, 80)

    const aligned = alignPlacements([pf, pc2], [pf, pc1, pc2], items, 'left')
    const byId = new Map(aligned.map((place) => [place.id, place]))

    expect(byId.get('pf')?.x).toBe(50)
    expect(byId.get('pc1')?.x).toBe(70)
    expect(byId.has('pc2')).toBe(false)
  })

  it('distributes three or more placements evenly along an axis', () => {
    const items = new Map([
      ['i1', makeItem('i1', 'note')],
      ['i2', makeItem('i2', 'note')],
      ['i3', makeItem('i3', 'note')],
    ])
    const p1 = makePlace('p1', 'i1', 0, 0, 100, 100)
    const p2 = makePlace('p2', 'i2', 120, 0, 100, 100)
    const p3 = makePlace('p3', 'i3', 400, 0, 100, 100)

    const distributed = distributePlacements([p1, p2, p3], [p1, p2, p3], items, 'horizontal')

    expect(distributed).toHaveLength(1)
    expect(distributed[0].id).toBe('p2')
    expect(distributed[0].x).toBe(200)
  })

  it('reorders layers without dropping foreground cards behind frames', () => {
    const items = new Map([
      ['f1', makeItem('f1', 'frame')],
      ['i1', makeItem('i1', 'note')],
      ['i2', makeItem('i2', 'note')],
    ])
    const pf = makePlace('pf', 'f1', 0, 0, 500, 400, { layer: -1 })
    const p1 = makePlace('p1', 'i1', 50, 50, 200, 120, { layer: 0 })
    const p2 = makePlace('p2', 'i2', 100, 80, 200, 120, { layer: 0 })

    const front = reorderLayer([p1], [pf, p1, p2], items, 'front')

    expect(front).toHaveLength(1)
    expect(front[0].id).toBe('p1')
    expect(front[0].layer).toBe(1)

    const back = reorderLayer([p1], [pf, p1, p2], items, 'back')
    const backMap = new Map(back.map((place) => [place.id, place]))

    expect(backMap.get('p2')?.layer).toBe(1)
    expect(backMap.get('p1')?.layer ?? p1.layer).toBe(0)
    expect(backMap.has('pf')).toBe(false)
  })

  it('finds connected placement components within visible nodes', () => {
    const edges = [
      create(ConnectionSchema, { id: 'e1', source: 'p1', target: 'p2' }),
      create(ConnectionSchema, { id: 'e2', source: 'p2', target: 'p3' }),
      create(ConnectionSchema, { id: 'e3', source: 'p4', target: 'p5' }),
    ]

    expect(
      connectedPlacementIds(['p1'], edges, new Set(['p1', 'p2', 'p3', 'p4', 'p5'])).sort(),
    ).toEqual(['p1', 'p2', 'p3'])
  })

  it('aligns the entire collection including nested tab cards', () => {
    const group = create(PlacementSchema, {
      id: 'group',
      collectionLayout: 'cloud',
      x: 200,
    })
    const panel = create(PlacementSchema, {
      id: 'panel',
      itemId: 'tabs',
      groupId: group.id,
      x: 224,
    })
    const child = create(PlacementSchema, { groupId: panel.id, x: 240 })
    const anchor = create(PlacementSchema, { id: 'anchor', x: 0 })
    const moved = alignPlacements(
      [anchor, group],
      [anchor, group, panel, child],
      new Map([['tabs', makeItem('tabs', 'tab_view')]]),
      'left',
    )

    expect(moved.map((p) => p.x)).toEqual([0, 24, 40])
  })

  it('duplicates the saved view layout and keeps collection references', () => {
    const group = create(PlacementSchema, {
      id: 'group',
      itemId: 'collection',
      collectionLayout: 'cloud',
      collectionView: { name: 'Notes', media: 'card' },
      width: 900,
    })
    const child = create(PlacementSchema, {
      id: 'child',
      itemId: 'note',
      groupId: group.id,
    })
    const board = create(BoardSchema, {
      items: [makeItem('collection', 'collection'), makeItem('note', 'note')],
      placements: [group, child],
    })
    const result = duplicateSelection(
      [{ ...group, width: 360 }],
      board,
      new Map(board.items.map((item) => [item.id, item])),
      {},
      (rect) => ({ ...rect, groupId: '', tabId: '' }),
    )!

    expect(result.change.create).toBeUndefined()
    expect(result.change.place).toMatchObject([
      {
        width: group.width,
        collectionLayout: group.collectionLayout,
        collectionView: group.collectionView,
      },
      { itemId: child.itemId, groupId: result.selectIds[0] },
    ])
  })

  it('duplicates frames with children and internal connections', () => {
    const frame = makeItem('f1', 'frame', { title: 'Group' })
    const note = makeItem('n1', 'note', { title: 'Card', text: 'Body' })
    const image = makeItem('img1', 'image', { title: 'Photo' })
    const pf = makePlace('pf', 'f1', 10, 20, 400, 300, { layer: -1 })
    const pn = makePlace('pn', 'n1', 30, 60, 150, 100, { groupId: 'pf' })
    const pimg = makePlace('pimg', 'img1', 210, 60, 150, 100, { groupId: 'pf' })
    const edge = create(ConnectionSchema, {
      id: 'e1',
      source: 'pn',
      target: 'pimg',
      label: 'ref',
      semantic: true,
    })
    const board = create(BoardSchema, {
      board: makeItem('b1', 'board'),
      items: [frame, note, image],
      placements: [pf, pn, pimg],
      connections: [edge],
    })
    const items = new Map([
      [frame.id, frame],
      [note.id, note],
      [image.id, image],
    ])

    const result = duplicateSelection([pf], board, items, {}, (rect) => ({
      ...rect,
      groupId: '',
      tabId: '',
    }))!

    expect(result.selectIds).toHaveLength(1)
    expect(result.change.create).toHaveLength(2) // frame + note cloned, image referenced
    expect(result.change.place).toHaveLength(3)
    expect(result.change.connect).toHaveLength(1)

    const dupFrameId = result.selectIds[0]
    const dupChildren = result.change.place!.filter((p) => p.groupId === dupFrameId)

    expect(dupChildren).toHaveLength(2)
    expect(dupChildren.some((p) => p.itemId === 'img1')).toBe(true)
  })
})
