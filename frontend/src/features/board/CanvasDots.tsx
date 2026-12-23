import { memo, startTransition, useEffect, useRef, useState } from 'react'
import { useReactFlowStoreApi } from '@xyflow/react'

const DOT_GAP = 24
const DOT_HIDE_ZOOM = 0.28
const FAR_ZOOM = 0.4
const OVERVIEW_ZOOM = 0.26
const CULL_OVERSCAN = 0.75
const CULL_HYSTERESIS = 0.15

export type WorldRect = {
  left: number
  top: number
  right: number
  bottom: number
}

export function intersectsRect(
  x: number,
  y: number,
  width: number,
  height: number,
  rect: WorldRect,
) {
  return (
    x + width >= rect.left &&
    x <= rect.right &&
    y + height >= rect.top &&
    y <= rect.bottom
  )
}

// Compute a buffered visible region in world coordinates with overscan and
// hysteresis so panning does not thrash React or DOM mount/unmount cycles.
export function useVisibleRegion(
  enabled: boolean,
  initialRect?: WorldRect,
): WorldRect | undefined {
  const { viewportStore } = useReactFlowStoreApi()
  const [region, setRegion] = useState<WorldRect | undefined>(() =>
    enabled ? initialRect : undefined,
  )

  useEffect(() => {
    if (!enabled) return

    let current = initialRect
    let raf = 0

    const update = () => {
      raf = 0
      const {
        transform: [tx, ty, zoom],
        width,
        height,
      } = viewportStore.getState()

      if (!width || !height || !zoom) return

      const vw = width / zoom
      const vh = height / zoom
      const left = -tx / zoom
      const top = -ty / zoom
      const right = left + vw
      const bottom = top + vh

      if (current) {
        const marginX = vw * CULL_HYSTERESIS
        const marginY = vh * CULL_HYSTERESIS
        const currentW = current.right - current.left
        const currentH = current.bottom - current.top
        const inside =
          left >= current.left + marginX &&
          right <= current.right - marginX &&
          top >= current.top + marginY &&
          bottom <= current.bottom - marginY
        const tightEnough = currentW <= vw * 4.5 && currentH <= vh * 4.5

        if (inside && tightEnough) return
      }

      const padX = vw * CULL_OVERSCAN
      const padY = vh * CULL_OVERSCAN
      const next: WorldRect = {
        left: left - padX,
        top: top - padY,
        right: right + padX,
        bottom: bottom + padY,
      }

      current = next
      startTransition(() => setRegion(next))
    }

    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(update)
    }

    update()

    const unsubscribe = viewportStore.subscribe(schedule)

    return () => {
      unsubscribe()
      if (raf) cancelAnimationFrame(raf)
    }
  }, [enabled, viewportStore, initialRect])

  return enabled ? region : undefined
}

// Update the dot grid and zoom-tier attribute directly from the viewport store
// so panning and zooming stay completely outside React's render loop.
export const CanvasDots = memo(function CanvasDots() {
  const { viewportStore } = useReactFlowStoreApi()
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let lastTier: '' | 'far' | 'overview' | undefined
    let lastZoom = -1

    const apply = () => {
      const el = ref.current

      if (!el) return

      const [x, y, zoom] = viewportStore.getState().transform
      const tier: '' | 'far' | 'overview' =
        zoom < OVERVIEW_ZOOM ? 'overview' : zoom < FAR_ZOOM ? 'far' : ''

      if (tier !== lastTier) {
        lastTier = tier
        const boardRoot = el.closest<HTMLElement>('.board-root')

        if (boardRoot) {
          if (tier) boardRoot.dataset.zoom = tier
          else delete boardRoot.dataset.zoom
        }
      }

      if (zoom < DOT_HIDE_ZOOM) {
        if (el.style.opacity !== '0') el.style.opacity = '0'

        return
      }

      const gap = DOT_GAP * zoom
      const ox = ((x % gap) + gap) % gap
      const oy = ((y % gap) + gap) % gap

      if (el.style.opacity !== '1') el.style.opacity = '1'

      if (zoom !== lastZoom) {
        lastZoom = zoom
        const radius = Math.max(0.5, 0.5 * zoom)

        el.style.backgroundSize = `${gap}px ${gap}px`
        el.style.setProperty('--dot-r', `${radius}px`)
      }

      el.style.backgroundPosition = `${ox}px ${oy}px`
    }

    apply()

    return viewportStore.subscribe(apply)
  }, [viewportStore])

  return <div ref={ref} className="canvas-dots" aria-hidden="true" />
})
