import type { Board, Content, Item } from '@/gen/mind/v1/board_pb'
import { webLink } from './model'

export function displayOf(item: Item) {
  const display = item.content?.properties.display

  if (['record', 'derivative'].includes(item.kind) && display === 'endpoint') {
    return display
  }
  if (item.master || item.content?.fields?.length) return 'composed'
  if (item.kind === 'document' && display === 'report') return display
  if (item.kind === 'image' && (display === 'screen' || display === 'preview')) {
    return display
  }
  if (item.kind === 'bookmark' && display === 'destination') return display

  return undefined
}

export function sourceUrl(value?: string) {
  if (!value || !/^https?:\/\//i.test(value)) return

  return webLink(value)?.href
}

export function sources(content: Content) {
  const links: { label: string; href: string }[] = []
  const primary = sourceUrl(content.url)

  if (primary) {
    links.push({
      label: content.properties.source_label || new URL(primary).hostname,
      href: primary,
    })
  }

  for (const [label, value] of Object.entries(content.properties)) {
    const href = sourceUrl(value)

    if (href && label !== 'api_url' && href !== primary) {
      links.push({ label, href })
    }
  }

  return links
}

export function tableFields(item: Item) {
  if (item.kind === 'drawing' || item.kind === 'shape') return []

  switch (displayOf(item)) {
    case 'composed':
      return item.content!.fields.map((field) => field.name)
    case 'report':
      return ['status']
    case 'endpoint':
    case 'preview':
      return ['method', 'path', 'status']
    case 'screen':
    case 'destination':
      return []
    default:
      return Object.keys(item.content!.properties)
  }
}

export type Port = { id: string; type: 'source' | 'target'; offset: number }

// Render connectors on the straight image edge. Keep saved offsets in card
// coordinates so changing the layout or resizing never rewrites an edge.
export function coverGeometry(
  width: number,
  height: number,
  ports?: Port[],
) {
  const header = Math.min(32, height * 0.4)
  const radius = Math.min(
    28,
    width / 2,
    (height - header) / 2,
  )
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

// Spread screen connections in the same order as their neighboring cards.
// An explicit endpoint height on a connection works on any card.
export function connectionPorts(board: Board, items: Map<string, Item>) {
  type Neighbor = { id: string; y: number; offset?: number }
  const groups = new Map<string, { source: Neighbor[]; target: Neighbor[] }>()
  const centers = new Map<string, number>()
  const ports = new Map<string, Port[]>()

  if (!board.connections.length) return ports

  for (const place of board.placements) {
    const item = items.get(place.itemId)

    if (item && displayOf(item) === 'screen') {
      groups.set(place.id, { source: [], target: [] })
    }

    centers.set(place.id, place.y + place.height / 2)
  }

  function add(
    place: string,
    type: Port['type'],
    neighbor: Neighbor,
  ) {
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

    add(
      source,
      'source',
      { id, y: centers.get(target) ?? 0, offset: edge.sourceOffset },
    )
    add(
      target,
      'target',
      { id, y: centers.get(source) ?? 0, offset: edge.targetOffset },
    )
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
