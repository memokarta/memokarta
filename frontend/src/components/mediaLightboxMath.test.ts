import { describe, expect, it } from 'vitest'
import {
  DEFAULT_TRANSFORM,
  MAX_LIGHTBOX_SCALE,
  MIN_LIGHTBOX_SCALE,
  clampScale,
  pointerDistance,
  pointerMidpoint,
  stepZoom,
  zoomAtPoint,
} from './mediaLightboxMath'

describe('mediaLightboxMath', () => {
  it('clamps scale within supported bounds', () => {
    expect(clampScale(0.1)).toBe(MIN_LIGHTBOX_SCALE)
    expect(clampScale(20)).toBe(MAX_LIGHTBOX_SCALE)
    expect(clampScale(2.5)).toBe(2.5)
  })

  it('zooms around the pointer position without shifting the point under the cursor', () => {
    const centerX = 500
    const centerY = 400
    const pointX = 600
    const pointY = 450

    const zoomed = zoomAtPoint(DEFAULT_TRANSFORM, 2, pointX, pointY, centerX, centerY)

    expect(zoomed.scale).toBe(2)
    // Point is (+100, +50) from center; at 2x scale it would move to (+200, +100),
    // so translation shifts by (-100, -50) to keep it under the pointer.
    expect(zoomed.x).toBe(-100)
    expect(zoomed.y).toBe(-50)
  })

  it('recenters when zooming back to fit or below 1x', () => {
    const zoomed = { scale: 2.5, x: -180, y: 90 }
    const reset = zoomAtPoint(zoomed, 1, 600, 450, 500, 400)

    expect(reset).toEqual({ scale: 1, x: 0, y: 0 })
  })

  it('steps zoom in and out within bounds', () => {
    const zoomedIn = stepZoom(1, 'in')
    expect(zoomedIn).toBeGreaterThan(1)

    const zoomedOut = stepZoom(zoomedIn, 'out')
    expect(zoomedOut).toBeCloseTo(1, 2)

    expect(stepZoom(MAX_LIGHTBOX_SCALE, 'in')).toBe(MAX_LIGHTBOX_SCALE)
    expect(stepZoom(MIN_LIGHTBOX_SCALE, 'out')).toBe(MIN_LIGHTBOX_SCALE)
  })

  it('computes pinch distance and midpoint between two pointers', () => {
    const a = { x: 100, y: 200 }
    const b = { x: 130, y: 240 }

    expect(pointerDistance(a, b)).toBe(50)
    expect(pointerMidpoint(a, b)).toEqual({ x: 115, y: 220 })
  })
})
