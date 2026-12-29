import type { Board, CardField, Content, Item } from '@/gen/mind/v1/board_pb'
import { webLink } from './model'

export const layouts = {
  record: ['compact'],
  note: ['compact'],
  derivative: ['compact'],
  document: ['summary'],
  image: ['cover', 'preview'],
  bookmark: ['destination'],
} as const

export function layoutOptions(kind: string): readonly string[] {
  return Object.hasOwn(layouts, kind)
    ? layouts[kind as keyof typeof layouts]
    : []
}

export function displayOf(item: Item) {
  const display = item.content?.properties.display

  if (display && layoutOptions(item.kind).includes(display)) return display

  const content = item.content
  const structured = content?.fields.length || content?.url

  if (item.master || (structured && ['note', 'record', 'document'].includes(item.kind))) {
    return 'composed'
  }

  return undefined
}

export const layoutKeys = new Set([
  'display',
  'source_label',
  'source_icon',
  'summary',
  'image_position',
  'active',
  'item_id',
  'board_id',
  'link_url',
  'link_label',
])

export function visibleFields(content: Content) {
  if (!content.composition.length) return content.fields

  const values = new Map(content.fields.map((field) => [field.name, field]))

  return content.composition.flatMap((name) => values.get(name) ?? [])
}

export function isPureLinkField(field: CardField) {
  return (
    field.kind === 'link' && !field.sourceUrl && Boolean(sourceUrl(field.value))
  )
}

export function splitTrailingLinks(fields: CardField[]) {
  let split = fields.length

  while (split > 0 && isPureLinkField(fields[split - 1])) {
    split -= 1
  }

  return {
    body: fields.slice(0, split),
    footerLinks: fields.slice(split),
  }
}

export type FieldRun =
  | { kind: 'field'; field: CardField }
  | { kind: 'links'; fields: CardField[] }

export function groupFieldRuns(fields: CardField[]): FieldRun[] {
  const runs: FieldRun[] = []

  for (const field of fields) {
    if (isPureLinkField(field)) {
      const last = runs.at(-1)

      if (last?.kind === 'links') {
        last.fields.push(field)
      } else {
        runs.push({ kind: 'links', fields: [field] })
      }
    } else {
      runs.push({ kind: 'field', field })
    }
  }

  return runs
}

export function sourceUrl(value?: string) {
  if (!value || !/^https?:\/\//i.test(value)) return

  return webLink(value)?.href
}

export function primarySource(content: Content) {
  const href = sourceUrl(content.url)

  if (!href) return

  return {
    label: content.properties.source_label || new URL(href).hostname,
    icon: content.properties.source_icon,
    href,
  }
}

export type Port = { id: string; type: 'source' | 'target'; offset: number }
export type Side = 'left' | 'right' | 'top' | 'bottom'
export type AutoPort = { id: string; type: 'source' | 'target'; side: Side }
export type EdgeSideRoute = { sourceHandle?: string; targetHandle?: string }

type Box = { x: number; y: number; width: number; height: number }

export function autoPortId(type: 'source' | 'target', side: Side) {
  return `auto:${type}:${side}`
}

// Route standard connections cleanly between facing edges so right-to-left and
// vertical connections never loop behind cards. Covers and explicit offsets
// keep fixed Right (source) and Left (target) ports.
export function edgeSides(
  source: Box,
  target: Box,
  options: { fixedSource?: boolean; fixedTarget?: boolean } = {},
): [Side, Side] {
  const sRight = source.x + source.width
  const tRight = target.x + target.width
  const sBottom = source.y + source.height
  const tBottom = target.y + target.height

  let autoSource: Side
  let autoTarget: Side

  if (target.x >= sRight - 8) {
    autoSource = 'right'
    autoTarget = 'left'
  } else if (source.x >= tRight - 8) {
    autoSource = 'left'
    autoTarget = 'right'
  } else if (target.y >= sBottom - 8) {
    autoSource = 'bottom'
    autoTarget = 'top'
  } else if (source.y >= tBottom - 8) {
    autoSource = 'top'
    autoTarget = 'bottom'
  } else {
    const dx = target.x + target.width / 2 - (source.x + source.width / 2)
    const dy = target.y + target.height / 2 - (source.y + source.height / 2)

    if (Math.abs(dx) >= Math.abs(dy)) {
      autoSource = dx >= 0 ? 'right' : 'left'
      autoTarget = dx >= 0 ? 'left' : 'right'
    } else {
      autoSource = dy >= 0 ? 'bottom' : 'top'
      autoTarget = dy >= 0 ? 'top' : 'bottom'
    }
  }

  return [
    options.fixedSource ? 'right' : autoSource,
    options.fixedTarget ? 'left' : autoTarget,
  ]
}

export function connectionAutoPorts(board: Board, items: Map<string, Item>) {
  const places = new Map(board.placements.map((place) => [place.id, place]))
  const handles = new Map<string, AutoPort[]>()
  const seen = new Map<string, Set<string>>()
  const routes = new Map<string, EdgeSideRoute>()

  function addPort(placeId: string, type: 'source' | 'target', side: Side) {
    const id = autoPortId(type, side)
    let known = seen.get(placeId)

    if (!known) {
      known = new Set()
      seen.set(placeId, known)
    }

    if (known.has(id)) return id

    known.add(id)
    const list = handles.get(placeId) ?? []

    list.push({ id, type, side })
    handles.set(placeId, list)

    return id
  }

  for (const edge of board.connections) {
    const src = places.get(edge.source)
    const tgt = places.get(edge.target)

    if (!src || !tgt) continue

    const srcItem = items.get(src.itemId)
    const tgtItem = items.get(tgt.itemId)
    const fixedSource =
      edge.sourceOffset !== undefined ||
      (srcItem !== undefined && displayOf(srcItem) === 'cover')
    const fixedTarget =
      edge.targetOffset !== undefined ||
      (tgtItem !== undefined && displayOf(tgtItem) === 'cover')
    const [sourceSide, targetSide] = edgeSides(src, tgt, {
      fixedSource,
      fixedTarget,
    })

    const sourceHandle =
      !fixedSource && sourceSide !== 'right'
        ? addPort(src.id, 'source', sourceSide)
        : undefined
    const targetHandle =
      !fixedTarget && targetSide !== 'left'
        ? addPort(tgt.id, 'target', targetSide)
        : undefined

    if (sourceHandle || targetHandle) {
      routes.set(edge.id, { sourceHandle, targetHandle })
    }
  }

  return { handles, routes }
}

// Render connectors on the straight image edge. Keep saved offsets in card
// coordinates so changing the layout or resizing never rewrites an edge.
export function coverGeometry(width: number, height: number, ports?: Port[]) {
  const header = Math.min(32, height * 0.4)
  const radius = Math.min(28, width / 2, (height - header) / 2)
  const top = (header + radius) / height
  const bottom = 1 - radius / height

  return {
    header,
    radius,
    ports: ports?.map((port) => ({
      ...port,
      offset: Math.max(top, Math.min(bottom, port.offset)),
    })),
  }
}

// Spread cover connections in the same order as their neighboring cards.
// An explicit height on a connection works on any card.
export function connectionPorts(board: Board, items: Map<string, Item>) {
  type Neighbor = { id: string; y: number; offset?: number }
  const groups = new Map<string, { source: Neighbor[]; target: Neighbor[] }>()
  const centers = new Map<string, number>()
  const ports = new Map<string, Port[]>()

  if (!board.connections.length) return ports

  for (const place of board.placements) {
    const item = items.get(place.itemId)

    if (item && displayOf(item) === 'cover') {
      groups.set(place.id, { source: [], target: [] })
    }

    centers.set(place.id, place.y + place.height / 2)
  }

  function add(place: string, type: Port['type'], neighbor: Neighbor) {
    const group = groups.get(place)

    if (group) {
      group[type].push(neighbor)
    } else if (neighbor.offset !== undefined) {
      const current = ports.get(place) ?? []

      current.push({ id: neighbor.id, type, offset: neighbor.offset })
      ports.set(place, current)
    }
  }

  for (const edge of board.connections) {
    const { id, source, target } = edge

    add(source, 'source', {
      id,
      y: centers.get(target) ?? 0,
      offset: edge.sourceOffset,
    })
    add(target, 'target', {
      id,
      y: centers.get(source) ?? 0,
      offset: edge.targetOffset,
    })
  }

  for (const [id, group] of groups) {
    const rows: Port[] = []

    for (const type of ['source', 'target'] as const) {
      const edges = group[type]

      edges.sort((a, b) => a.y - b.y)
      edges.forEach(({ id, offset }, index) => {
        rows.push({ id, type, offset: offset ?? (index + 0.5) / edges.length })
      })
    }

    ports.set(id, rows)
  }

  return ports
}
