export type LightboxTransform = {
  scale: number
  x: number
  y: number
}

export const MIN_LIGHTBOX_SCALE = 0.5
export const MAX_LIGHTBOX_SCALE = 8
export const DEFAULT_TRANSFORM: LightboxTransform = { scale: 1, x: 0, y: 0 }

export function clampScale(scale: number) {
  return Math.min(MAX_LIGHTBOX_SCALE, Math.max(MIN_LIGHTBOX_SCALE, scale))
}

/**
 * Zooms to `nextScale` while keeping the point `(pointX, pointY)` stationary
 * relative to the viewport center `(centerX, centerY)`.
 */
export function zoomAtPoint(
  current: LightboxTransform,
  nextScale: number,
  pointX: number,
  pointY: number,
  centerX: number,
  centerY: number,
): LightboxTransform {
  const scale = clampScale(nextScale)

  if (scale === current.scale) return current

  // If resetting to <= 1, smoothly recenter so the media doesn't float offscreen.
  if (scale <= 1) {
    return { scale, x: 0, y: 0 }
  }

  const ratio = scale / current.scale
  const relX = pointX - centerX
  const relY = pointY - centerY

  return {
    scale,
    x: relX - (relX - current.x) * ratio,
    y: relY - (relY - current.y) * ratio,
  }
}

export function stepZoom(scale: number, direction: 'in' | 'out'): number {
  const factor = direction === 'in' ? 1.35 : 1 / 1.35

  return clampScale(Number((scale * factor).toFixed(3)))
}

export function pointerDistance(
  a: { x: number; y: number },
  b: { x: number; y: number },
) {
  return Math.hypot(b.x - a.x, b.y - a.y)
}

export function pointerMidpoint(
  a: { x: number; y: number },
  b: { x: number; y: number },
) {
  return {
    x: (a.x + b.x) / 2,
    y: (a.y + b.y) / 2,
  }
}
