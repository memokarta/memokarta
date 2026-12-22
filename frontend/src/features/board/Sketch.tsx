import { useRef, type PointerEvent } from 'react'
import { useReactFlow, type XYPosition } from '@xyflow/react'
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
  commit: (change: Change) => void
  select: (ids: string[]) => void
}

export function Sketch({ tool, places, commit, select }: Props) {
  const flow = useReactFlow()
  const line = useRef<SVGPolylineElement>(null)
  const origin = useRef({ x: 0, y: 0 })
  const lasso = tool === 'lasso'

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

    points.clear()

    if (coords.length < 2) return

    if (lasso) {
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

    commit({ create: [card], place: [{ ...place, x, y, width, height }] })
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
