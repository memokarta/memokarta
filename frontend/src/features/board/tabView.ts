import type { Translate } from '@/lib/locale'
import type { Board, Placement } from '@/gen/mind/v1/board_pb'

export type TabSelection = Record<string, string>
type Bounds = Pick<Placement, 'x' | 'y' | 'width' | 'height'>

export function initialTabs(t: Translate) {
  return [1, 2].map((number) => ({
    id: crypto.randomUUID(),
    label: t('Tab', 'Вкладка') + ' ' + number,
  }))
}

export function selectedTab(panel: Placement, selection: TabSelection) {
  const active = selection[panel.id]

  return panel.tabs.some((tab) => tab.id === active)
    ? active
    : panel.tabs[0]?.id ?? ''
}

// Only the projected canvas changes. The full layout still owns history,
// group movement, inactive cards and every connection.
export function visibleTabs(board: Board, selection: TabSelection) {
  const active = new Map<string, string>()

  for (const place of board.placements) {
    if (place.tabs.length) {
      active.set(place.id, selectedTab(place, selection))
    }
  }

  if (!active.size) return board

  const hidden = new Set<string>()

  for (const place of board.placements) {
    if (place.tabId && active.get(place.groupId) !== place.tabId) {
      hidden.add(place.id)
    }
  }

  if (!hidden.size) return board

  return {
    ...board,
    placements: board.placements.filter((place) => !hidden.has(place.id)),
    connections: board.connections.filter((edge) =>
      !hidden.has(edge.source) && !hidden.has(edge.target),
    ),
  }
}

export function inPanel<T extends Bounds>(
  place: T,
  panel: Placement,
  tabId: string,
) {
  const left = panel.x + 12
  const top = panel.y + 60
  const right = panel.x + panel.width - 12
  const bottom = panel.y + panel.height - 12
  const scale = Math.min(
    1,
    (right - left) / place.width,
    (bottom - top) / place.height,
  )
  const width = Math.max(24, place.width * scale)
  const height = Math.max(24, place.height * scale)

  return {
    ...place,
    x: Math.max(left, Math.min(place.x, right - width)),
    y: Math.max(top, Math.min(place.y, bottom - height)),
    width,
    height,
    groupId: panel.id,
    tabId,
  }
}

export function panelAt(panels: Placement[], place: Bounds) {
  const x = place.x + place.width / 2
  const y = place.y + place.height / 2

  return panels.find((p) =>
    x >= p.x && x <= p.x + p.width &&
    y >= p.y + 48 && y <= p.y + p.height,
  )
}
