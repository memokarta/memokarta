import type { Translate } from '@/lib/locale'
import { create } from '@bufbuild/protobuf'
import {
  PlacementSchema,
  type Board,
  type Item,
  type Placement,
} from '@/gen/mind/v1/board_pb'
import { fileUrl } from '@/lib/api'
import { initialTabs, inPanel } from '../tabView'
import { measureImage } from '../imageSize'
import { contains } from '../model'
import { columnWidth, gap, inset, pack } from './layout'

export type Layout = 'cloud' | 'masonry'
export type Filter = { group: string; ids: Set<string> }

export function mediaKind(item: Item) {
  if (item.kind === 'image') return 'image'

  if (
    item.kind === 'file' &&
    item.content!.properties.mediaType?.startsWith('video/')
  )
    return 'video'

  return 'card'
}

export function arrangeGroup(
  group: Placement,
  children: Placement[],
  mode = group.collectionLayout,
) {
  const columns =
    mode === 'masonry'
      ? Math.min(7, Math.ceil(Math.sqrt(children.length)))
      : undefined
  const layout = pack(
    children.map((child) => child.height),
    columns,
    columnWidth(children.some((p) => p.tabs.length > 0)) + gap,
  )
  const width = Math.max(360, layout.width + inset * 2)
  const height = Math.max(160, layout.height + inset * 2)
  const x = group.x
  const y = group.y

  return [
    { ...group, x, y, width, height, layer: -1, collectionLayout: mode },
    ...children.map((place, index) => ({
      ...place,
      x: x + (width - layout.width) / 2 + layout.points[index].x,
      y: y + (height - layout.height) / 2 + layout.points[index].y,
      groupId: group.id,
      tabId: '',
    })),
  ]
}

export async function layoutMembers(
  group: Placement,
  board: Board,
  entries: Item[],
  t: Translate,
) {
  const existing = new Map(
    board.placements
      .filter((p) => p.groupId === group.id)
      .map((p) => [p.itemId, p]),
  )
  const width = columnWidth(entries.some((item) => item.kind === 'tab_view'))
  const children = await Promise.all(
    entries.map(async (item) => {
      const current = existing.get(item.id)
      const placed =
        current ?? board.placements.find((p) => p.itemId === item.id)
      const source =
        placed ??
        (item.kind === 'image'
          ? await measureImage(fileUrl(item.assetId)).catch(() => undefined)
          : undefined)
      const ratio =
        source && mediaKind(item) !== 'card'
          ? source.height / source.width
          : 0.72

      return create(PlacementSchema, {
        autoHeight: current?.autoHeight,
        layer: current?.layer,
        id: current?.id ?? crypto.randomUUID(),
        itemId: item.id,
        tabs: item.kind === 'tab_view' ? placed?.tabs ?? initialTabs(t) : [],
        width,
        height: current?.autoHeight && current.height
          ? current.height
          : Math.max(40, Math.round(width * ratio)),
      })
    }),
  )

  const layout = arrangeGroup(group, children)
  const [box] = layout
  const members = new Set([...existing.values()].map((p) => p.id))
  const nearby = board.placements.filter(
    (p) =>
      p.id !== group.id &&
      p.id !== group.groupId &&
      p.groupId !== group.id &&
      !members.has(p.groupId) &&
      p.y < box.y + box.height + 48 &&
      p.y + p.height + 48 > box.y,
  )
  let left = box.x

  for (const p of nearby.sort((a, b) => a.x - b.x)) {
    if (p.x < left + box.width + 48 && p.x + p.width + 48 > left) {
      left = p.x + p.width + 72
    }
  }

  const parent = board.placements.find((p) => p.id === group.groupId)

  if (parent && !contains(parent, {
    x: left + box.width / 2,
    y: box.y + box.height / 2,
  })) {
    box.groupId = ''
  }

  return left === box.x
    ? layout
    : layout.map((p) => ({ ...p, x: p.x + left - box.x }))
}

export function movedGroupContents(
  board: Board,
  layout: Iterable<Placement>,
  updates?: ReadonlyMap<string, Placement>,
) {
  const panels = new Map<string, Placement>()

  for (const place of layout) {
    if (!place.collectionLayout) panels.set(place.id, place)
  }

  if (!panels.size) return []

  const previous = new Map(board.placements.map((p) => [p.id, p]))
  const cards: Placement[] = []

  for (const original of board.placements) {
    const card = updates?.get(original.id) ?? original
    const panel = panels.get(card.groupId)
    const translated = card !== original && card.groupId === original.groupId
    const old = translated
      ? updates?.get(card.groupId) ?? previous.get(card.groupId)
      : previous.get(card.groupId)

    if (!panel || !old) continue

    const moved = {
      ...card,
      x: card.x + panel.x - old.x,
      y: card.y + panel.y - old.y,
    }

    cards.push(
      !panel.tabs.length || (panel.width === old.width && panel.height === old.height)
        ? moved
        : inPanel(
            moved,
            panel,
            card.tabId,
          ),
    )
  }

  return cards
}

export function filterGroups(board: Board, filters: Filter[]) {
  if (!filters.length) return board

  const hidden = new Set<string>()
  const changed = new Map<string, Placement>()

  for (const { group, ids } of filters) {
    const root = board.placements.find((p) => p.id === group)

    if (!root?.collectionLayout) continue

    const members = board.placements
      .filter((p) => p.groupId === group)
      .sort((a, b) => a.y - b.y || a.x - b.x)
    const visible = members.filter((p) => ids.has(p.itemId))

    for (const member of members) {
      if (!ids.has(member.itemId)) hidden.add(member.id)
    }

    const width = columnWidth(visible.some((p) => p.tabs.length > 0))
    const layout = arrangeGroup(
      root,
      visible.map((p) => ({
        ...p,
        width,
        height: Math.max(40, Math.round((p.height * width) / p.width)),
      })),
    )
    const dx = (root.width - layout[0].width) / 2
    const dy = (root.height - layout[0].height) / 2

    for (const place of layout) {
      changed.set(place.id, { ...place, x: place.x + dx, y: place.y + dy })
    }
  }

  for (const card of movedGroupContents(board, changed.values())) {
    changed.set(card.id, card)
  }

  for (const card of board.placements) {
    if (hidden.has(card.groupId)) hidden.add(card.id)
  }

  return {
    ...board,
    placements: board.placements
      .filter((p) => !hidden.has(p.id))
      .map((p) => changed.get(p.id) ?? p),
    connections: board.connections.filter(
      (edge) => !hidden.has(edge.source) && !hidden.has(edge.target),
    ),
  }
}
