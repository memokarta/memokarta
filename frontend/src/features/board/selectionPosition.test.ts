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

  it('places the bar centered above the selection when there is room', () => {
    const pos = computeSelectionBarPosition({
      ...base,
      rect: { left: 400, top: 300, right: 600, bottom: 500 },
    })

    expect(pos.placement).toBe('top')
    expect(pos.left).toBe(500)
    expect(pos.top).toBe(300 - BAR_GAP - base.barHeight)
  })

  it('flips below the selection when the selection is near the top chrome', () => {
    const pos = computeSelectionBarPosition({
      ...base,
      rect: { left: 400, top: 40, right: 600, bottom: 220 },
    })

    expect(pos.placement).toBe('bottom')
    expect(pos.top).toBe(220 + BAR_GAP)
    expect(pos.menuSide).toBe('bottom')
  })

  it('clamps horizontally inside the viewport margins', () => {
    const leftEdge = computeSelectionBarPosition({
      ...base,
      rect: { left: -100, top: 300, right: 40, bottom: 420 },
    })
    expect(leftEdge.left).toBe(BAR_MARGIN + base.barWidth / 2)

    const rightEdge = computeSelectionBarPosition({
      ...base,
      rect: { left: 1240, top: 300, right: 1400, bottom: 420 },
    })
    expect(rightEdge.left).toBe(base.viewportWidth - BAR_MARGIN - base.barWidth / 2)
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

  it('places the bar below when preferBelow is set and space permits', () => {
    const pos = computeSelectionBarPosition({
      ...base,
      rect: { left: 400, top: 300, right: 600, bottom: 420 },
      preferBelow: true,
    })

    expect(pos.placement).toBe('bottom')
    expect(pos.top).toBe(420 + BAR_GAP)
  })
})
