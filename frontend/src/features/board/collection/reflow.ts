import type { Placement } from '@/gen/mind/v1/board_pb'
import { columnWidth, gap, inset } from './layout'

function middle(card: Placement) {
  return card.y + card.height / 2
}

// Retain each column's position in the cloud. Running the initial packer again
// would send unrelated cards to new columns and lose the user's drop target.
export function reflow(
  group: Placement,
  members: Placement[],
  moves: ReadonlyMap<string, Placement>,
) {
  const columns = new Map<number, Placement[]>()
  const extents = new Map<number, { top: number; bottom: number }>()
  const origin = group.x + inset
  const stride = columnWidth(members.some((p) => p.tabs.length > 0)) + gap

  for (const member of members) {
    const oldIndex = Math.round((member.x - origin) / stride)
    const previous = extents.get(oldIndex)

    extents.set(oldIndex, {
      top: Math.min(member.y, previous?.top ?? Infinity),
      bottom: Math.max(member.y + member.height, previous?.bottom ?? -Infinity),
    })

    const card = moves.get(member.id) ?? member

    if (card.groupId !== group.id) continue

    const index = Math.round((card.x - origin) / stride)
    const column = columns.get(index) ?? []

    column.push(card)
    columns.set(index, column)
  }

  if (!columns.size) return []

  const packed: Placement[] = []
  let x = origin
  let top = Infinity
  let bottom = -Infinity

  for (const index of [...columns.keys()].sort((a, b) => a - b)) {
    const column = columns.get(index)!
    const height = column.reduce((sum, p) => sum + p.height + gap, -gap)
    const width = Math.max(...column.map((p) => p.width))
    const previous = extents.get(index)
    const center = previous
      ? (previous.top + previous.bottom) / 2
      : group.y + group.height / 2
    let y =
      group.collectionLayout === 'masonry'
        ? group.y + inset
        : center - height / 2

    top = Math.min(top, y)
    bottom = Math.max(bottom, y + height)

    if (moves.size) {
      column.sort(
        (a, b) =>
          middle(a) - middle(b) ||
          Number(moves.has(b.id)) - Number(moves.has(a.id)),
      )
    } else {
      // Measuring wrapped text can move its center past the next card.
      column.sort((a, b) => a.y - b.y)
    }

    for (const card of column) {
      packed.push({ ...card, x, y })
      y += card.height + gap
    }

    x += width + gap
  }

  const width = Math.max(360, x - origin - gap + inset * 2)
  const height = Math.max(160, bottom - top + inset * 2)

  return [{ ...group, y: top - inset, width, height }, ...packed]
}
