import { create } from '@bufbuild/protobuf'
import {
  ApplyChangesRequestSchema,
  ItemSchema,
  type Board,
  type Item,
} from '@/gen/mind/v1/board_pb'
import type { Change } from './model'

export type LayoutEdit = { change: Change; reference?: Item }

// Replay unconfirmed edits on the latest snapshot. A refetch or a collaborator's
// change can arrive at any time, including before our own response.
export function projectLayout(
  board: Board,
  edit: LayoutEdit,
  version?: number,
): Board {
  if (version && board.board!.version >= version) return board

  const change = create(ApplyChangesRequestSchema, edit.change)
  const items = new Map(board.items.map((item) => [item.id, item]))
  const placements = new Map(board.placements.map((p) => [p.id, p]))
  const connections = new Map(board.connections.map((edge) => [edge.id, edge]))

  if (edit.reference && !items.has(edit.reference.id)) {
    items.set(edit.reference.id, edit.reference)
  }

  for (const card of change.create) {
    if (items.has(card.id)) continue

    items.set(
      card.id,
      create(ItemSchema, {
        id: card.id,
        kind: card.kind,
        assetId: card.assetId,
        parent: board.board!.id,
        content: card.content,
        visibility: 'workspace',
        version: version ? 1 : 0,
        epoch: 1,
      }),
    )
  }

  for (const id of change.remove) placements.delete(id)
  for (const place of change.place) placements.set(place.id, place)
  for (const id of change.disconnect) connections.delete(id)
  for (const edge of change.connect) connections.set(edge.id, edge)

  const used = new Set<string>()

  for (const place of placements.values()) {
    used.add(place.itemId)

    if (place.groupId && !placements.has(place.groupId)) {
      placements.set(place.id, { ...place, groupId: '' })
    }
  }

  return {
    ...board,
    board: version ? { ...board.board!, version } : board.board,
    items: [...items.values()].filter((item) => used.has(item.id)),
    placements: [...placements.values()],
    connections: [...connections.values()].filter(
      (edge) => placements.has(edge.source) && placements.has(edge.target),
    ),
  }
}

export type CardEdit = {
  id: string
  before: string
  after: string
} & (
  | { field: 'title' | 'url' }
  | { field: 'text'; index: number }
)

export function projectCard(item: Item, edit: CardEdit): Item {
  if (item.id !== edit.id) return item

  const content = item.content!

  if (edit.field === 'text') {
    const lines = content.text.split('\n')
    const index = lines.flatMap((line, i) => line ? [i] : [])[edit.index]

    if (lines[index] !== edit.before) return item

    lines[index] = edit.after

    return { ...item, content: { ...content, text: lines.join('\n') } }
  }

  if (content[edit.field] !== edit.before) return item

  const next = { ...content, [edit.field]: edit.after }

  if (edit.field === 'url' && edit.after) {
    const oldHost = content.url && new URL(content.url).hostname

    if (!content.title || content.title === oldHost) {
      next.title = new URL(edit.after).hostname
    }
  }

  return { ...item, content: next }
}
