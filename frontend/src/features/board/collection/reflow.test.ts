import { create } from '@bufbuild/protobuf'
import { expect, test } from 'vitest'
import { PlacementSchema } from '@/gen/mind/v1/board_pb'
import { reflow } from './reflow'

const group = create(PlacementSchema, {
  id: 'group',
  collectionLayout: 'cloud',
  width: 479,
  height: 257,
})

function tile(id: string, x: number, y: number) {
  return create(PlacementSchema, {
    id,
    x,
    y,
    width: 211,
    height: 100,
    groupId: group.id,
  })
}

const members = [
  tile('a', 24, 24),
  tile('b', 24, 133),
  tile('c', 244, 24),
  tile('d', 244, 133),
]

test.each(['cloud', 'masonry'])(
  'inserts into a %s column and closes the old gap',
  (mode) => {
    const dropped = { ...members[0], x: 222, y: 82 }
    const [frame, ...cards] = reflow(
      { ...group, collectionLayout: mode },
      members,
      new Map([['a', dropped]]),
    )

    expect(cards.map((card) => card.id)).toEqual(['b', 'c', 'a', 'd'])
    expect(cards.map((card) => card.x)).toEqual([24, 244, 244, 244])
    expect(cards[2].y - cards[1].y).toBe(109)
    expect(cards[3].y - cards[2].y).toBe(109)
    expect(cards[0].y).toBe(mode === 'cloud' ? 78.5 : 24)
    expect(frame.height).toBe(366)
    expect(reflow(frame, cards, new Map())).toEqual([frame, ...cards])
  },
)

test('dragging a member outside leaves a packed group behind', () => {
  const moves = new Map([['a', { ...members[0], groupId: '', x: -300 }]])
  const [, ...cards] = reflow(group, members, moves)

  expect(cards.map((card) => card.id)).toEqual(['b', 'c', 'd'])
  expect(cards[0].y).toBe(78.5)
})

test('measuring a tall note preserves row order and moves the next row', () => {
  const [, first, second] = reflow(
    { ...group, collectionLayout: 'masonry' },
    [{ ...members[0], height: 480 }, ...members.slice(1)],
    new Map(),
  )

  expect(first.id).toBe('a')
  expect(second.id).toBe('b')
  expect(second.y).toBe(first.y + 480 + 9)
})
