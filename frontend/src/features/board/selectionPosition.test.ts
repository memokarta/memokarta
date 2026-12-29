import { describe, expect, it } from 'vitest'
import {
  BAR_GAP,
  BAR_MARGIN,
  BAR_SAFE_TOP,
  computeSelectionBarPosition,
} from './selectionPosition'

describe('computeSelectionBarPosition', () => {
  const base = {
    barWidth: 320,
    barHeight: 46,
    viewportWidth: 1280,
    viewportHeight: 800,
    safeBottom: 96,
  }

  it('places the bar centered below the selection when there is room', () => {
    const pos = computeSelectionBarPosition({
      ...base,
      rect: { left: 400, top: 200, right: 600, bottom: 380 },
    })

    expect(pos.placement).toBe('bottom')
    expect(pos.left).toBe(500)
    expect(pos.top).toBe(380 + BAR_GAP)
  })

  it('flips above the selection when the selection is near the bottom dock', () => {
    const pos = computeSelectionBarPosition({
      ...base,
      rect: { left: 400, top: 520, right: 600, bottom: 680 },
    })

    expect(pos.placement).toBe('top')
    expect(pos.top).toBe(520 - BAR_GAP - base.barHeight)
    expect(pos.menuSide).toBe('top')
  })

  it('clamps horizontally inside the viewport margins', () => {
    const leftEdge = computeSelectionBarPosition({
      ...base,
      rect: { left: -100, top: 200, right: 40, bottom: 320 },
    })
    expect(leftEdge.left).toBe(BAR_MARGIN + base.barWidth / 2)

    const rightEdge = computeSelectionBarPosition({
      ...base,
      rect: { left: 1240, top: 200, right: 1400, bottom: 320 },
    })
    expect(rightEdge.left).toBe(
      base.viewportWidth - BAR_MARGIN - base.barWidth / 2,
    )
  })

  it('clamps vertically inside safe bounds when a huge selection fills the screen', () => {
    const pos = computeSelectionBarPosition({
      ...base,
      rect: { left: 100, top: -200, right: 1100, bottom: 1200 },
    })

    expect(pos.top).toBeGreaterThanOrEqual(BAR_SAFE_TOP)
    expect(pos.top + base.barHeight).toBeLessThanOrEqual(
      base.viewportHeight - base.safeBottom,
    )
  })
})
