import { useRef, useState, type PointerEvent } from 'react'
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
  const path = useRef<XYPosition[]>([])
  const [points, show] = useState('')
  const lasso = tool === 'lasso'

  function point(event: PointerEvent) {
    const { clientX: x, clientY: y } = event
    const previous = path.current.at(-1)

    if (previous && Math.hypot(previous.x - x, previous.y - y) < 2) return
    if (path.current.length >= 4000) return

    path.current.push({ x, y })
    show(path.current.map((p) => p.x + ',' + p.y).join(' '))
  }

  function finish() {
    const coords = path.current.map((point) =>
      flow.screenToFlowPosition(point, { snapToGrid: false }),
    )

    path.current = []
    show('')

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
        event.currentTarget.setPointerCapture(event.pointerId)
        point(event)
      }}
      onPointerMove={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) point(event)
      }}
      onPointerUp={finish}
      onPointerCancel={finish}
    >
      <polyline
        points={points}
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
