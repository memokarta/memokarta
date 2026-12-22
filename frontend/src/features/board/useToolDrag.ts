import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { useReactFlow, type XYPosition } from '@xyflow/react'
import { kinds, type Kind } from './model'

type Gesture = {
  id: number
  kind: Kind
  start: XYPosition
  dragging: boolean
}

type Preview = {
  kind: Kind
  point: XYPosition
}

export function useToolDrag(
  closeMenu: () => void,
  drop: (kind: Kind, point: XYPosition) => void,
) {
  const flow = useReactFlow()
  const gesture = useRef<Gesture | null>(null)
  const [preview, show] = useState<Preview>()

  function cancel() {
    gesture.current = null
    show(undefined)
  }

  useEffect(() => {
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || !gesture.current?.dragging) return

      event.preventDefault()
      cancel()
    }

    window.addEventListener(
      'keydown',
      escape,
      true,
    )
    window.addEventListener('blur', cancel)

    return () => {
      window.removeEventListener(
        'keydown',
        escape,
        true,
      )
      window.removeEventListener('blur', cancel)
    }
  }, [])

  function start(kind: Kind) {
    return (event: PointerEvent) => {
      if (!event.isPrimary || event.button !== 0) return

      event.currentTarget.setPointerCapture(event.pointerId)
      gesture.current = {
        kind,
        id: event.pointerId,
        start: { x: event.clientX, y: event.clientY },
        dragging: false,
      }
    }
  }

  function position(event: PointerEvent, kind: Kind) {
    const { clientX: x, clientY: y } = event
    const target = document.elementFromPoint(x, y)

    if (!target?.closest('.react-flow, .sketch')) return

    // Snap the top-left corner just like React Flow does when moving a card.
    const { width, height } = kinds[kind]
    const zoom = flow.getZoom()
    const origin = flow.screenToFlowPosition({
      x: x - (width * zoom) / 2,
      y: y - (height * zoom) / 2,
    })

    return {
      x: Math.round(origin.x) + width / 2,
      y: Math.round(origin.y) + height / 2,
    }
  }

  function onPointerMove(event: PointerEvent) {
    const active = gesture.current

    if (active?.id !== event.pointerId) return

    if (!active.dragging) {
      const { x, y } = active.start

      if (Math.hypot(event.clientX - x, event.clientY - y) < 6) return

      // Capture on the dock so a menu item can unmount and a drag can't click it.
      event.currentTarget.setPointerCapture(event.pointerId)
      active.dragging = true
      closeMenu()
    }

    const point = position(event, active.kind)

    show(point && { kind: active.kind, point })
  }

  function onPointerUp(event: PointerEvent) {
    const active = gesture.current

    if (active?.id !== event.pointerId) return

    cancel()

    if (!active.dragging) return

    const point = position(event, active.kind)

    if (point) drop(active.kind, point)
  }

  function onLostPointerCapture(event: PointerEvent) {
    if (
      event.target === event.currentTarget &&
      gesture.current?.id === event.pointerId
    ) {
      cancel()
    }
  }

  return {
    preview,
    start,
    handlers: {
      onPointerMove,
      onPointerUp,
      onPointerCancel: cancel,
      onLostPointerCapture,
    },
  }
}
