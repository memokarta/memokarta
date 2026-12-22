import { useCallback, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import { useInternalNode, useReactFlow, type XYPosition } from '@xyflow/react'
import { report } from '@/lib/notice'
import type { Placement } from '@/gen/mind/v1/board_pb'
import { makeCard, type Tool, type Change } from './model'

function inside(polygon: XYPosition[], x: number, y: number) {
  let selected = false

  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i],
      b = polygon[j]

    if (
      a.y > y !== b.y > y &&
      x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x
    ) {
      selected = !selected
    }
  }

  return selected
}

type Props = {
  tool: Tool
  places: Placement[]
  commit: (change: Change) => Promise<void>
  select: (ids: string[]) => void
  groupAt: (rect: XYPosition & { width: number; height: number }) =>
    XYPosition & { groupId: string; tabId: string }
}

type Preview = { id: string; points: string }

function StrokePreview({
  stroke,
  remove,
}: {
  stroke: Preview
  remove: (id: string) => void
}) {
  const node = useInternalNode(stroke.id)

  // Keep the live line until React Flow has mounted its replacement.
  useLayoutEffect(() => {
    if (node) remove(stroke.id)
  }, [node, stroke.id, remove])

  return (
    <polyline
      points={stroke.points}
      fill="none"
      stroke="var(--ink)"
      strokeWidth={3}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  )
}

export function Sketch({ tool, places, commit, select, groupAt }: Props) {
  const flow = useReactFlow()
  const line = useRef<SVGPolylineElement>(null)
  const origin = useRef({ x: 0, y: 0 })
  const lasso = tool === 'lasso'
  const [previews, setPreviews] = useState<Preview[]>([])
  const remove = useCallback((id: string) => {
    setPreviews((strokes) => strokes.filter((stroke) => stroke.id !== id))
  }, [])

  function point(event: PointerEvent<SVGSVGElement>) {
    const points = line.current!.points
    const x = event.clientX - origin.current.x
    const y = event.clientY - origin.current.y

    if (points.length >= 4000) return

    if (points.length) {
      const last = points.getItem(points.length - 1)

      if (Math.hypot(last.x - x, last.y - y) < 2) return
    }

    // The browser owns the live line. Appending one point avoids serializing
    // and reparsing the entire stroke on every pointer event.
    const sample = event.currentTarget.createSVGPoint()

    sample.x = x
    sample.y = y
    points.appendItem(sample)
  }

  function finish(event: PointerEvent<SVGSVGElement>) {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return

    point(event)
    const points = line.current!.points
    const viewport = flow.getViewport()
    const coords = Array.from(points, (p) => ({
      x: (p.x - viewport.x) / viewport.zoom,
      y: (p.y - viewport.y) / viewport.zoom,
    }))

    if (coords.length < 2) {
      points.clear()

      return
    }

    if (lasso) {
      points.clear()
      select(
        places
          .filter((place) =>
            inside(
              coords,
              place.x + place.width / 2,
              place.y + place.height / 2,
            ),
          )
          .map((place) => place.id),
      )

      return
    }

    const x = Math.min(...coords.map((p) => p.x)) - 4
    const y = Math.min(...coords.map((p) => p.y)) - 4
    const width = Math.max(24, Math.max(...coords.map((p) => p.x)) - x + 4)
    const height = Math.max(24, Math.max(...coords.map((p) => p.y)) - y + 4)
    const stroke =
      'M' +
      coords
        .map((p) => (p.x - x).toFixed(1) + ' ' + (p.y - y).toFixed(1))
        .join(' L')
    const { card, place } = makeCard(
      'drawing',
      { x, y },
      { properties: { path: stroke, box: '0 0 ' + width + ' ' + height } },
    )

    const preview = {
      id: place.id,
      points: line.current!.getAttribute('points')!,
    }

    setPreviews((strokes) => [...strokes, preview])
    points.clear()
    void commit({
      create: [card],
      place: [{ ...place, ...groupAt({ x, y, width, height }) }],
    }).catch((error) => {
      remove(place.id)
      report(error)
    })
  }

  return (
    <svg
      className="sketch"
      onPointerDown={(event) => {
        if (!event.isPrimary || event.button !== 0) return

        const bounds = event.currentTarget.getBoundingClientRect()

        origin.current = { x: bounds.left, y: bounds.top }
        line.current!.points.clear()
        event.currentTarget.setPointerCapture(event.pointerId)
        point(event)
      }}
      onPointerMove={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) point(event)
      }}
      onPointerUp={finish}
      onPointerCancel={() => line.current?.points.clear()}
    >
      {previews.map((stroke) => (
        <StrokePreview key={stroke.id} stroke={stroke} remove={remove} />
      ))}
      <polyline
        ref={line}
        fill={lasso ? '#396cff14' : 'none'}
        stroke={lasso ? 'var(--blue)' : 'var(--ink)'}
        strokeWidth={lasso ? 1.5 : 3}
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeDasharray={lasso ? '5 5' : undefined}
      />
    </svg>
  )
}
