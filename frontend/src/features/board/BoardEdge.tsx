import { memo } from 'react'
import { create } from 'zustand'
import {
  BaseEdge,
  Position,
  getBezierPath,
  type Edge,
  type EdgeProps,
} from '@xyflow/react'

type ActiveNodeState = {
  hovered?: string
  focused?: string
  active?: string
  setHovered: (id?: string) => void
  setFocused: (id?: string) => void
  reset: () => void
}

export const useActiveNode = create<ActiveNodeState>((set) => ({
  hovered: undefined,
  focused: undefined,
  active: undefined,
  setHovered: (hovered) =>
    set((state) => {
      if (state.hovered === hovered) return state

      const active = hovered ?? state.focused

      return { hovered, active }
    }),
  setFocused: (focused) =>
    set((state) => {
      if (state.focused === focused) return state

      const active = state.hovered ?? focused

      return { focused, active }
    }),
  reset: () =>
    set((state) =>
      state.hovered || state.focused || state.active
        ? { hovered: undefined, focused: undefined, active: undefined }
        : state,
    ),
}))

export type BoardEdgeData = {
  semantic: boolean
}

export type CanvasEdge = Edge<BoardEdgeData, 'board'>

const emphasizedStyle = {
  stroke: 'var(--blue)',
  strokeWidth: 2.8,
}
const emphasizedDashedStyle = {
  stroke: 'var(--blue)',
  strokeWidth: 2.8,
  strokeDasharray: '6 5',
}
const semanticStyle = {
  stroke: '#5387ff',
  strokeWidth: 1.8,
}
const plainStyle = {
  stroke: '#8999af',
  strokeWidth: 1.8,
  strokeDasharray: '6 5',
}

const emphasizedLabelStyle = { fill: 'var(--blue)', fontSize: 11 }
const defaultLabelStyle = { fill: 'var(--subtle)', fontSize: 11 }
const labelBgStyle = { fill: 'var(--surface)', stroke: 'var(--line)' }
const labelBgPadding: [number, number] = [8, 5]

const markerIds = {
  emphasized: 'mk-edge-arrow-blue',
  semantic: 'mk-edge-arrow-semantic',
  plain: 'mk-edge-arrow-plain',
} as const

export const EdgeMarkers = memo(function EdgeMarkers() {
  return (
    <svg className="react-flow__marker" aria-hidden="true">
      <defs>
        {(
          [
            [markerIds.emphasized, 'var(--blue)'],
            [markerIds.semantic, '#5387ff'],
            [markerIds.plain, '#8999af'],
          ] as const
        ).map(([id, color]) => (
          <marker
            key={id}
            className="react-flow__arrowhead"
            id={id}
            markerWidth="15"
            markerHeight="15"
            viewBox="-10 -10 20 20"
            markerUnits="strokeWidth"
            orient="auto-start-reverse"
            refX="0"
            refY="0"
          >
            <polyline
              className="arrowclosed"
              style={{ stroke: color, fill: color, strokeWidth: 1 }}
              strokeLinecap="round"
              strokeLinejoin="round"
              points="-5,-4 0,0 -5,4 -5,-4"
            />
          </marker>
        ))}
      </defs>
    </svg>
  )
})

export const BoardEdge = memo(function BoardEdge({
  source,
  target,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition = Position.Bottom,
  targetPosition = Position.Top,
  label,
  selected,
  data,
  interactionWidth,
}: EdgeProps<CanvasEdge>) {
  const connected = useActiveNode(
    (state) => state.active === source || state.active === target,
  )
  const semantic = data?.semantic ?? false
  const emphasized = connected || Boolean(selected)
  const [path, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
  })
  const style = emphasized
    ? semantic
      ? emphasizedStyle
      : emphasizedDashedStyle
    : semantic
      ? semanticStyle
      : plainStyle
  const markerEnd = `url('#${
    emphasized
      ? markerIds.emphasized
      : semantic
        ? markerIds.semantic
        : markerIds.plain
  }')`

  return (
    <g className={connected ? 'connected-edge' : undefined}>
      <BaseEdge
        path={path}
        labelX={labelX}
        labelY={labelY}
        label={label}
        labelStyle={emphasized ? emphasizedLabelStyle : defaultLabelStyle}
        labelBgPadding={labelBgPadding}
        labelBgStyle={labelBgStyle}
        labelBgBorderRadius={6}
        style={style}
        markerEnd={markerEnd}
        interactionWidth={interactionWidth}
      />
    </g>
  )
})
