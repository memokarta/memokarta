import type { XYPosition } from '@xyflow/react'
import type { Board, Connection, Item, Placement } from '@/gen/mind/v1/board_pb'
import type { Translate } from '@/lib/locale'
import { layoutKeys } from './blocks'
import { bounds, defaultLayer, kindName, title, type Change } from './model'
import { inPanel, selectedTab, type TabSelection } from './tabView'

export type AlignMode = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom'
export type DistributeAxis = 'horizontal' | 'vertical'

const containerKinds = new Set(['frame', 'column', 'tab_view'])
const cloneableKinds = new Set([
  'note',
  'text',
  'record',
  'checklist',
  'bookmark',
  'shape',
  'drawing',
  'frame',
  'column',
  'tab_view',
  'tabs',
  'list',
  'columns',
])
const nonColorableKinds = new Set(['image', 'text', 'list', 'columns', 'tabs'])
const autoHeightKinds = new Set(['record', 'note', 'derivative'])

export function isContainerKind(kind?: string) {
  return Boolean(kind && containerKinds.has(kind))
}

export function isColorable(item?: Item) {
  return Boolean(
    item && item.version > 0 && !nonColorableKinds.has(item.kind),
  )
}

export function supportsAutoHeight(item?: Item) {
  return Boolean(item && autoHeightKinds.has(item.kind))
}

export function activeTheme(): 'light' | 'dark' {
  return document.documentElement.classList.contains('dark') ? 'dark' : 'light'
}

export function orderPlacements(places: Placement[]) {
  return [...places].sort((a, b) => {
    if (Math.abs(a.y - b.y) > 24) return a.y - b.y
    if (a.x !== b.x) return a.x - b.x

    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
  })
}

export function selectedItemIds(places: Placement[]) {
  const seen = new Set<string>()
  const result: string[] = []

  for (const place of orderPlacements(places)) {
    if (seen.has(place.itemId)) continue

    seen.add(place.itemId)
    result.push(place.itemId)
  }

  return result
}

export function formatSelectionIds(places: Placement[]) {
  return selectedItemIds(places).join('\n')
}

function formatCardMarkdown(item: Item, multiple: boolean, t: Translate) {
  const content = item.content
  const lines: string[] = []
  const headingPrefix = multiple ? '## ' : '# '
  const label = content?.title?.trim()

  if (label) {
    lines.push(headingPrefix + label)
  } else if (multiple || !content?.text?.trim()) {
    lines.push(headingPrefix + title(item, t))
  }

  if (item.kind === 'checklist' && content?.text) {
    const entries = content.text
      .split('\n')
      .filter(Boolean)
      .map((line) =>
        line.startsWith('[x] ')
          ? '- [x] ' + line.slice(4)
          : '- [ ] ' + line,
      )

    if (entries.length) lines.push(entries.join('\n'))
  } else if (content?.text?.trim()) {
    lines.push(content.text.trim())
  }

  if (content?.url?.trim()) {
    lines.push(content.url.trim())
  }

  if (content?.fields.length) {
    const fieldLines = content.fields
      .filter((field) => field.name || field.value)
      .map((field) =>
        field.name ? `- **${field.name}**: ${field.value}` : `- ${field.value}`,
      )

    if (fieldLines.length) lines.push(fieldLines.join('\n'))
  }

  if (content?.rows.length) {
    const rowLines = content.rows.map((row) =>
      row.url ? `- [${row.label || row.url}](${row.url})` : `- ${row.label}`,
    )

    lines.push(rowLines.join('\n'))
  }

  if (content?.columns.length) {
    const colLines = content.columns.map((column) => {
      const items = column.rows.map((row) =>
        row.url ? `  - [${row.label || row.url}](${row.url})` : `  - ${row.label}`,
      )

      return [`- **${column.title}**`, ...items].join('\n')
    })

    lines.push(colLines.join('\n'))
  }

  if (content?.properties) {
    const props = Object.entries(content.properties).filter(
      ([key, value]) =>
        value &&
        !layoutKeys.has(key) &&
        !['path', 'box', 'shape', 'active', 'start_frame_id', 'mobile_focus_id', 'sections_id', 'legend_id'].includes(
          key,
        ),
    )

    if (props.length) {
      lines.push(props.map(([key, value]) => `- **${key}**: ${value}`).join('\n'))
    }
  }

  if (content?.tags.length) {
    lines.push(content.tags.map((tag) => '#' + tag).join(' '))
  }

  return lines.join('\n\n')
}

export function formatSelectionMarkdown(
  places: Placement[],
  items: Map<string, Item>,
  t: Translate,
) {
  const ids = selectedItemIds(places)
  const multiple = ids.length > 1
  const sections: string[] = []

  for (const id of ids) {
    const item = items.get(id)

    if (!item) continue

    const section = formatCardMarkdown(item, multiple, t)

    if (section) sections.push(section)
  }

  return sections.join('\n\n---\n\n')
}

export function pngFilename(
  board: Board,
  selected: Placement[],
  items: Map<string, Item>,
  t: Translate,
) {
  let base: string

  if (selected.length === 1) {
    const item = items.get(selected[0].itemId)

    base = item?.content?.title?.trim() || (item ? kindName(item.kind, t) : 'card')
  } else {
    const boardName = board.board ? title(board.board, t) : 'memokarta'

    base = `${boardName}-selection`
  }

  const cleaned = Array.from(base, (ch) => (ch.charCodeAt(0) < 32 ? ' ' : ch))
    .join('')
    .replace(/[<>:"/\\|?*]+/g, ' ')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 80)

  return (cleaned || 'memokarta') + '.png'
}

export function withMovedChildren(
  moved: Placement[],
  all: Placement[],
  items: Map<string, Item>,
) {
  const byId = new Map(all.map((place) => [place.id, place]))
  const updates = new Map<string, Placement>()

  for (const next of moved) {
    const before = byId.get(next.id)

    if (!before || (before.x === next.x && before.y === next.y)) continue

    updates.set(next.id, next)
  }

  for (const [id, next] of updates) {
    const before = byId.get(id)!
    const kind = items.get(before.itemId)?.kind

    if (!before.collectionLayout && !isContainerKind(kind)) continue

    const dx = next.x - before.x
    const dy = next.y - before.y

    for (const child of all) {
      if (child.groupId !== id || updates.has(child.id)) continue

      updates.set(child.id, {
        ...child,
        x: child.x + dx,
        y: child.y + dy,
      })
    }
  }

  return [...updates.values()]
}

export function alignPlacements(
  selected: Placement[],
  all: Placement[],
  items: Map<string, Item>,
  mode: AlignMode,
) {
  if (selected.length < 2) return []

  const box = bounds(selected)
  const moved = selected.map((place) => {
    switch (mode) {
      case 'left':
        return { ...place, x: Math.round(box.x) }
      case 'center':
        return {
          ...place,
          x: Math.round(box.x + (box.width - place.width) / 2),
        }
      case 'right':
        return { ...place, x: Math.round(box.x + box.width - place.width) }
      case 'top':
        return { ...place, y: Math.round(box.y) }
      case 'middle':
        return {
          ...place,
          y: Math.round(box.y + (box.height - place.height) / 2),
        }
      case 'bottom':
        return { ...place, y: Math.round(box.y + box.height - place.height) }
    }
  })

  return withMovedChildren(moved, all, items)
}

export function distributePlacements(
  selected: Placement[],
  all: Placement[],
  items: Map<string, Item>,
  axis: DistributeAxis,
) {
  if (selected.length < 3) return []

  const horizontal = axis === 'horizontal'
  const sorted = [...selected].sort((a, b) => {
    const centerA = horizontal ? a.x + a.width / 2 : a.y + a.height / 2
    const centerB = horizontal ? b.x + b.width / 2 : b.y + b.height / 2

    if (centerA !== centerB) return centerA - centerB

    const posA = horizontal ? a.x : a.y
    const posB = horizontal ? b.x : b.y

    if (posA !== posB) return posA - posB

    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
  })

  const first = sorted[0]
  const last = sorted[sorted.length - 1]
  const span = horizontal
    ? last.x + last.width - first.x
    : last.y + last.height - first.y
  const sum = sorted.reduce(
    (total, place) => total + (horizontal ? place.width : place.height),
    0,
  )
  const gap = (span - sum) / (sorted.length - 1)
  let cursor =
    (horizontal ? first.x + first.width : first.y + first.height) + gap

  const moved: Placement[] = [first]

  for (let i = 1; i < sorted.length - 1; i++) {
    const place = sorted[i]
    const next = horizontal
      ? { ...place, x: Math.round(cursor) }
      : { ...place, y: Math.round(cursor) }

    moved.push(next)
    cursor += (horizontal ? place.width : place.height) + gap
  }

  moved.push(last)

  return withMovedChildren(moved, all, items)
}

function overlaps(a: Placement, b: Placement) {
  return (
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y
  )
}

function effectiveLayer(place: Placement, items: Map<string, Item>) {
  return place.layer || defaultLayer(items.get(place.itemId)?.kind ?? '')
}

export function reorderLayer(
  selected: Placement[],
  all: Placement[],
  items: Map<string, Item>,
  direction: 'front' | 'back',
) {
  if (!selected.length) return []

  const selectedIds = new Set(selected.map((place) => place.id))
  const updates = new Map<string, Placement>()

  for (const containerGroup of [true, false]) {
    const picked = selected.filter(
      (place) => isContainerKind(items.get(place.itemId)?.kind) === containerGroup,
    )

    if (!picked.length) continue

    const peers = all.filter(
      (place) =>
        !selectedIds.has(place.id) &&
        isContainerKind(items.get(place.itemId)?.kind) === containerGroup,
    )

    if (!peers.length) continue

    if (direction === 'front') {
      const maxPeer = Math.max(
        ...peers.map((place) => effectiveLayer(place, items)),
      )

      if (containerGroup) {
        if (maxPeer < -1) {
          const target = maxPeer + 1

          for (const place of picked) {
            if (effectiveLayer(place, items) !== target) {
              updates.set(place.id, { ...place, layer: target })
            }
          }
        } else {
          for (const place of picked) {
            if (effectiveLayer(place, items) !== -1) {
              updates.set(place.id, { ...place, layer: -1 })
            }
          }
          for (const peer of peers) {
            if (
              effectiveLayer(peer, items) >= -1 &&
              picked.some((place) => overlaps(place, peer))
            ) {
              updates.set(peer.id, { ...peer, layer: -2 })
            }
          }
        }
      } else {
        const target = Math.max(1, maxPeer + 1)

        for (const place of picked) {
          if (effectiveLayer(place, items) < target) {
            updates.set(place.id, { ...place, layer: target })
          }
        }
      }
    } else if (containerGroup) {
      const minPeer = Math.min(
        ...peers.map((place) => effectiveLayer(place, items)),
      )
      const target = Math.min(-2, minPeer - 1)

      for (const place of picked) {
        if (effectiveLayer(place, items) > target) {
          updates.set(place.id, { ...place, layer: target })
        }
      }
    } else {
      const overlapping = peers.filter((peer) =>
        picked.some((place) => overlaps(place, peer)),
      )
      const reference = overlapping.length ? overlapping : peers
      const minPeer = Math.min(
        ...reference.map((place) => effectiveLayer(place, items)),
      )

      if (minPeer > 0) {
        const target = minPeer - 1

        for (const place of picked) {
          if (effectiveLayer(place, items) !== target) {
            updates.set(place.id, { ...place, layer: target })
          }
        }
      } else {
        for (const place of picked) {
          if (effectiveLayer(place, items) !== 0) {
            updates.set(place.id, { ...place, layer: 0 })
          }
        }
        for (const peer of reference) {
          if (effectiveLayer(peer, items) <= 0) {
            updates.set(peer.id, { ...peer, layer: 1 })
          }
        }
      }
    }
  }

  return [...updates.values()]
}

export function connectedPlacementIds(
  start: string[],
  connections: Connection[],
  visibleIds: Set<string>,
) {
  const adjacency = new Map<string, string[]>()

  for (const edge of connections) {
    if (!visibleIds.has(edge.source) || !visibleIds.has(edge.target)) continue

    let sourceNeighbors = adjacency.get(edge.source)

    if (!sourceNeighbors) {
      sourceNeighbors = []
      adjacency.set(edge.source, sourceNeighbors)
    }

    sourceNeighbors.push(edge.target)

    let targetNeighbors = adjacency.get(edge.target)

    if (!targetNeighbors) {
      targetNeighbors = []
      adjacency.set(edge.target, targetNeighbors)
    }

    targetNeighbors.push(edge.source)
  }

  const visited = new Set<string>(start.filter((id) => visibleIds.has(id)))
  const queue = [...visited]

  while (queue.length) {
    const current = queue.shift()!

    for (const neighbor of adjacency.get(current) ?? []) {
      if (visited.has(neighbor)) continue

      visited.add(neighbor)
      queue.push(neighbor)
    }
  }

  return [...visited]
}

export function duplicateSelection(
  selected: Placement[],
  board: Board,
  items: Map<string, Item>,
  tabs: TabSelection,
  groupAt: (rect: XYPosition & { width: number; height: number }) => XYPosition & {
    groupId: string
    tabId: string
  },
): { change: Change; selectIds: string[] } | undefined {
  if (!selected.length) return undefined

  const byId = new Map(board.placements.map((place) => [place.id, place]))
  const included = new Map<string, Placement>(
    selected.map((place) => [place.id, byId.get(place.id) ?? place]),
  )

  // Include children of any selected container so duplicating a frame or
  // tabbed frame brings its cards along.
  let added = true

  while (added) {
    added = false

    for (const place of board.placements) {
      if (included.has(place.id) || !place.groupId) continue
      if (!included.has(place.groupId)) continue

      included.set(place.id, place)
      added = true
    }
  }

  const placeMap = new Map<string, string>()

  for (const id of included.keys()) {
    placeMap.set(id, crypto.randomUUID())
  }

  const create: NonNullable<Change['create']> = []
  const place: NonNullable<Change['place']> = []
  const offset = 36

  for (const original of included.values()) {
    const item = items.get(original.itemId)

    if (!item) continue

    const newPlaceId = placeMap.get(original.id)!
    let itemId = original.itemId

    const parent = included.get(original.groupId)

    if (!parent?.collectionLayout && cloneableKinds.has(item.kind)) {
      itemId = crypto.randomUUID()
      const source = item.content

      create.push({
        id: itemId,
        kind: item.kind,
        assetId: '',
        content: source
          ? {
              title: source.title,
              text: source.text,
              url: source.url,
              color: source.color,
              tags: [...source.tags],
              properties: { ...source.properties },
              rows: source.rows.map((row) => ({ ...row })),
              columns: source.columns.map((column) => ({
                title: column.title,
                rows: column.rows.map((row) => ({ ...row })),
              })),
              fields: source.fields.map((field) => ({ ...field })),
              composition: [...source.composition],
              notes: [],
            }
          : {},
      })
    }

    let x = Math.round(original.x + offset)
    let y = Math.round(original.y + offset)
    let groupId = ''
    let tabId = ''

    if (original.groupId && placeMap.has(original.groupId)) {
      groupId = placeMap.get(original.groupId)!
      tabId = original.tabId
    } else if (original.groupId && original.tabId) {
      const parent = byId.get(original.groupId)

      if (parent?.tabs.length) {
        const fitted = inPanel(
          { x, y, width: original.width, height: original.height },
          parent,
          selectedTab(parent, tabs),
        )

        x = fitted.x
        y = fitted.y
        groupId = fitted.groupId
        tabId = fitted.tabId
      }
    } else if (!original.collectionLayout && !isContainerKind(item.kind)) {
      const assigned = groupAt({
        x,
        y,
        width: original.width,
        height: original.height,
      })

      x = assigned.x
      y = assigned.y
      groupId = assigned.groupId
      tabId = assigned.tabId
    }

    place.push({
      id: newPlaceId,
      itemId,
      x,
      y,
      width: original.width,
      height: original.height,
      layer: original.layer,
      groupId,
      tabId,
      autoHeight: original.autoHeight,
      collectionLayout: original.collectionLayout,
      collectionView: original.collectionView,
      tabs: original.tabs.map((tab) => ({ id: tab.id, label: tab.label })),
    })
  }

  if (!place.length) return undefined

  const connect: NonNullable<Change['connect']> = []

  for (const edge of board.connections) {
    const source = placeMap.get(edge.source)
    const target = placeMap.get(edge.target)

    if (!source || !target) continue

    connect.push({
      id: crypto.randomUUID(),
      source,
      target,
      label: edge.label,
      semantic: edge.semantic,
      sourceOffset: edge.sourceOffset,
      targetOffset: edge.targetOffset,
    })
  }

  const selectIds = selected
    .map((entry) => placeMap.get(entry.id))
    .filter((id): id is string => Boolean(id))

  return {
    change: {
      ...(create.length ? { create } : {}),
      place,
      ...(connect.length ? { connect } : {}),
    },
    selectIds,
  }
}
