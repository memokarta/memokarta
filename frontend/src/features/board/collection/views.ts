import type { Translate } from '@/lib/locale'
import { create } from '@bufbuild/protobuf'
import {
  PlacementSchema,
  type Board,
  type Item,
  type Placement,
} from '@/gen/mind/v1/board_pb'
import { filterItems } from './filters'
import { layoutMembers, movedGroupContents } from './group'

export function newView(board: Board, itemId: string, source?: Placement) {
  const anchor = source ?? board.placements.find((p) => p.itemId === itemId)

  return create(PlacementSchema, {
    id: crypto.randomUUID(),
    itemId,
    x: anchor ? anchor.x + anchor.width + 140 : 0,
    y: anchor?.y ?? 0,
    collectionLayout: anchor?.collectionLayout || 'cloud',
  })
}

// Existing board references can survive a workspace transfer. New placements
// must belong to this board's workspace.
export function placeableItems(board: Board, items: Item[]) {
  const placed = new Set(board.placements.map((p) => p.itemId))

  return items.filter(
    (item) =>
      item.id !== board.board?.id &&
      (!item.workspaceId ||
        item.workspaceId === board.workspaceId ||
        placed.has(item.id)),
  )
}

// Build changes from the full board. Transient filters must never remove
// placements in another view, even when both refer to the same item.
export async function planViews(
  board: Board,
  groups: Placement[],
  items: Item[],
  t: Translate,
  forceGroupId?: string,
) {
  const place: Placement[] = []
  const remove: string[] = []
  const candidates = placeableItems(board, items)
  let working = board

  for (const group of groups) {
    const matches = filterItems(candidates, group.collectionView)
    const members = board.placements.filter((p) => p.groupId === group.id)
    const ids = new Set(matches.map((item) => item.id))
    const obsolete = members.filter((p) => !ids.has(p.itemId))

    const previous = board.placements.find((p) => p.id === group.id)
    const unchanged =
      !obsolete.length && members.length === matches.length && previous

    if (unchanged && group.id !== forceGroupId) continue

    // A rename or equivalent filter edit keeps manual ordering intact.
    if (
      unchanged &&
      previous.collectionLayout === group.collectionLayout &&
      previous.collectionView !== group.collectionView
    ) {
      place.push(group)
      continue
    }

    const layout = await layoutMembers(
      group,
      working,
      matches.slice().reverse(),
      t,
    )

    place.push(...layout)
    remove.push(...obsolete.map((p) => p.id))
    working = {
      ...working,
      placements: [
        ...working.placements.filter(
          (p) => p.id !== group.id && p.groupId !== group.id,
        ),
        ...layout,
      ],
    }
  }

  place.push(...movedGroupContents(board, place))

  return { place, remove }
}
