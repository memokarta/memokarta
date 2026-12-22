import type { Connection, Placement } from '@/gen/mind/v1/board_pb'
import { bounds } from './model'

export async function arrange(places: Placement[], edges: Connection[]) {
  const { default: ELK } = await import('elkjs/lib/elk.bundled.js')
  const box = bounds(places)
  const selected = new Set(places.map((p) => p.id))
  const graph = await new ELK().layout({
    id: 'root',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': 'RIGHT',
      'elk.spacing.nodeNode': '36',
      'elk.layered.spacing.nodeNodeBetweenLayers': '100',
    },
    children: places.map(({ id, width, height }) => ({ id, width, height })),
    edges: edges
      .filter((edge) => selected.has(edge.source) && selected.has(edge.target))
      .map((edge) => ({
        id: edge.id,
        sources: [edge.source],
        targets: [edge.target],
      })),
  })
  const results = new Map(graph.children?.map((node) => [node.id, node]))

  return places.map((place) => {
    const node = results.get(place.id)!

    return { ...place, x: box.x + (node.x ?? 0), y: box.y + (node.y ?? 0) }
  })
}
