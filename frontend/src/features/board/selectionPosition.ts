export type ScreenRect = {
  left: number
  top: number
  right: number
  bottom: number
}

export type BarLayout = {
  left: number
  top: number
  placement: 'top' | 'bottom'
  menuSide: 'top' | 'bottom'
}

export const BAR_GAP = 14
export const BAR_MARGIN = 12
export const BAR_SAFE_TOP = 80

export function computeSelectionBarPosition({
  rect,
  barWidth,
  barHeight,
  viewportWidth,
  viewportHeight,
  safeBottom,
  preferBelow = false,
}: {
  rect: ScreenRect
  barWidth: number
  barHeight: number
  viewportWidth: number
  viewportHeight: number
  safeBottom: number
  preferBelow?: boolean
}): BarLayout {
  const halfWidth = barWidth / 2
  const minCenterX = BAR_MARGIN + halfWidth
  const maxCenterX = Math.max(minCenterX, viewportWidth - BAR_MARGIN - halfWidth)
  const rawCenterX = (rect.left + rect.right) / 2
  const left = Math.min(maxCenterX, Math.max(minCenterX, rawCenterX))

  const maxTop = Math.max(BAR_SAFE_TOP, viewportHeight - safeBottom - barHeight)
  const aboveTop = rect.top - BAR_GAP - barHeight
  const belowTop = rect.bottom + BAR_GAP
  const aboveFits = aboveTop >= BAR_SAFE_TOP && aboveTop <= maxTop
  const belowFits = belowTop <= maxTop && belowTop >= BAR_SAFE_TOP

  let top: number
  let placement: 'top' | 'bottom'

  if (preferBelow && belowFits) {
    top = belowTop
    placement = 'bottom'
  } else if (aboveFits) {
    top = aboveTop
    placement = 'top'
  } else if (belowFits) {
    top = belowTop
    placement = 'bottom'
  } else {
    // Selection spans past both edges or is mostly off-screen: anchor near the
    // visible side with more room, clamped inside the safe viewport band.
    const spaceAbove = rect.top - BAR_SAFE_TOP
    const spaceBelow = viewportHeight - safeBottom - rect.bottom

    if (spaceBelow > spaceAbove) {
      top = Math.min(maxTop, Math.max(BAR_SAFE_TOP, belowTop))
      placement = 'bottom'
    } else {
      top = Math.min(maxTop, Math.max(BAR_SAFE_TOP, aboveTop))
      placement = 'top'
    }
  }

  // Open dropdown menus toward whichever half of the screen has more room.
  const menuSide = top < viewportHeight * 0.42 ? 'bottom' : 'top'

  return { left, top, placement, menuSide }
}
