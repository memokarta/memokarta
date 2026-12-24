import { create } from '@bufbuild/protobuf'
import { replaceEqualDeep } from '@tanstack/react-query'
import {
  ApplyChangesRequestSchema,
  CollectionPreviewSchema,
  ItemSchema,
  type Board,
  type Item,
} from '@/gen/mind/v1/board_pb'
import type { Change } from './model'

function byId(a: { id: string }, b: { id: string }) {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

// Inserting a placement shifts array indices. Reuse unchanged entries by id
// so React Flow can skip every card and edge that was not edited.
function shareRows<T extends { id: string }>(before: T[], next: T[]) {
  if (before === next) return before

  const saved = new Map(before.map((row) => [row.id, row]))
  const rows = next.map((row) => replaceEqualDeep(saved.get(row.id), row))

  return rows.length === before.length &&
    rows.every((row, i) => row === before[i])
    ? before
    : rows
}

export function shareBoard(before: unknown, updated: unknown): Board {
  const prior = before as Board | undefined
  const next = updated as Board

  if (!prior || prior.board?.id !== next.board?.id) return next

  // Never regress a confirmed board layout to an older in-flight GetBoard response.
  if (
    prior.board &&
    next.board &&
    prior.board.version > next.board.version &&
    prior.canEdit === next.canEdit
  ) {
    return prior
  }

  const board = replaceEqualDeep(prior.board, next.board)
  const items = shareRows(prior.items, next.items)
  const placements = shareRows(prior.placements, next.placements)
  const connections = shareRows(prior.connections, next.connections)
  const ancestors = shareRows(prior.ancestors, next.ancestors)

  if (
    board === prior.board &&
    items === prior.items &&
    placements === prior.placements &&
    connections === prior.connections &&
    ancestors === prior.ancestors &&
    next.canEdit === prior.canEdit &&
    next.workspaceId === prior.workspaceId
  ) {
    return prior
  }

  return { ...next, board, items, placements, connections, ancestors }
}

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

    const picked = card.collectionItemIds.map((id) => items.get(id))
    const source = card.master && items.get(card.master.id)?.content

    items.set(
      card.id,
      create(ItemSchema, {
        id: card.id,
        kind: card.kind,
        assetId: card.assetId,
        parent: card.master?.id || board.board!.id,
        master: card.master,
        content: source
          ? {
              ...source,
              color: card.content?.color || source.color,
              composition: card.content?.composition.length
                ? card.content.composition
                : source.composition,
            }
          : card.content,
        collection:
          card.kind === 'collection'
            ? create(CollectionPreviewSchema, {
                count: picked.length,
                entries: picked.slice(0, 4).flatMap((entry) =>
                  entry
                    ? [
                        {
                          id: entry.id,
                          kind: entry.kind,
                          label:
                            entry.content?.title ||
                            entry.content?.text.split('\n')[0],
                          color: entry.content?.color,
                        },
                      ]
                    : [],
                ),
              })
            : undefined,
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
      placements.set(place.id, { ...place, groupId: '', tabId: '' })
    }
  }

  return {
    ...board,
    board: version ? { ...board.board!, version } : board.board,
    items: [...items.values()].filter((item) => used.has(item.id)),
    // Match the server's ordered layout maps before the response arrives.
    placements: [...placements.values()].sort(byId),
    connections: [...connections.values()]
      .filter(
        (edge) => placements.has(edge.source) && placements.has(edge.target),
      )
      .sort(byId),
  }
}

export type CardEdit = {
  id: string
  before: string
  after: string
} & ({ field: 'title' | 'url' | 'color' } | { field: 'text'; index: number })

export function projectCard(item: Item, edit: CardEdit): Item {
  if (item.id !== edit.id) return item

  const content = item.content!

  if (edit.field === 'text') {
    const lines = content.text.split('\n')
    const index = lines.flatMap((line, i) => (line ? [i] : []))[edit.index]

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
