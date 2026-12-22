import { create } from '@bufbuild/protobuf'
import { describe, expect, it } from 'vitest'
import { BoardSchema } from '@/gen/mind/v1/board_pb'
import { inverse, makeCard } from './model'

describe('board history', () => {
  it('restores connections and group membership on undo', () => {
    const board = create(BoardSchema, {
      placements: [{ id: 'frame' }, { id: 'a', groupId: 'frame' }, { id: 'b' }],
      connections: [{ id: 'edge', source: 'frame', target: 'b' }],
    })
    const undo = inverse(board, { remove: ['frame'] })

    expect(undo.place?.map((p) => p.id)).toEqual(['frame', 'a'])
    expect(undo.connect?.[0].id).toBe('edge')
  })

  it('undoes a new placement without deleting its item', () => {
    const { card, place } = makeCard('note', { x: 0, y: 0 })
    const undo = inverse(create(BoardSchema), {
      create: [card],
      place: [place],
    })

    expect(undo.remove).toEqual([place.id])
    expect(undo.create).toBeUndefined()
    expect(place.itemId).toBe(card.id)
  })
})
