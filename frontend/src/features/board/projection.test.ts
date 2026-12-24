import { create } from '@bufbuild/protobuf'
import { describe, expect, it } from 'vitest'
import { BoardSchema } from '@/gen/mind/v1/board_pb'
import { shareBoard } from './projection'

function boardAt(version: number, height: number, canEdit = true, text = 'Hello') {
  return create(BoardSchema, {
    canEdit,
    workspaceId: 'ws-1',
    board: { id: 'board-1', kind: 'board', version },
    items: [{ id: 'item-1', kind: 'note', version: 1, content: { text } }],
    placements: [{ id: 'place-1', itemId: 'item-1', x: 10, y: 20, width: 200, height }],
  })
}

describe('shareBoard', () => {
  it('ignores stale lower-version snapshots when edit permission is unchanged', () => {
    const confirmed = boardAt(8, 330)
    const stale = boardAt(7, 360)

    expect(shareBoard(confirmed, stale)).toBe(confirmed)
  })

  it('applies equal-version snapshots when a child item changes', () => {
    const prior = boardAt(8, 330, true, 'Before')
    const updated = boardAt(8, 330, true, 'After')
    const result = shareBoard(prior, updated)

    expect(result.items[0].content?.text).toBe('After')
    expect(result.placements).toBe(prior.placements)
  })

  it('applies newer versions and permission changes', () => {
    const prior = boardAt(8, 330, true)
    const newer = boardAt(9, 300, true)
    const revoked = boardAt(7, 360, false)

    expect(shareBoard(prior, newer).placements[0].height).toBe(300)
    expect(shareBoard(prior, revoked).canEdit).toBe(false)
  })
})
