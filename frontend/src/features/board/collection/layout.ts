export const stride = 220
export const gap = 9
export const inset = 24

export function columnWidth(hasTabs: boolean) {
  return hasTabs ? 240 : stride - gap
}

export function pack(
  heights: number[],
  masonryColumns?: number,
  step = stride,
) {
  const columns = new Map<number, { top: number; bottom: number }>()
  const points = heights.map((height) => {
    let best = Infinity
    let x = 0
    let y = 0

    function consider(left: number, top: number) {
      const score = masonryColumns
        ? top
        : (left / 1.55) ** 2 + (top + height / 2) ** 2

      if (score < best) {
        best = score
        x = left
        y = top
      }
    }

    const edge = Math.ceil(columns.size / 2)

    for (
      let i = masonryColumns ? 0 : -edge;
      i <= (masonryColumns ? masonryColumns - 1 : edge);
      i++
    ) {
      const left = i * step
      const column = columns.get(left)

      if (!column) {
        consider(left, masonryColumns ? 0 : -height / 2)
      } else {
        consider(left, column.bottom + gap)

        if (!masonryColumns) consider(left, column.top - gap - height)
      }
    }

    const column = columns.get(x)

    columns.set(x, {
      top: Math.min(column?.top ?? y, y),
      bottom: Math.max(column?.bottom ?? y + height, y + height),
    })

    return { x, y, height }
  })

  const left = Math.min(0, ...columns.keys())
  const top = Math.min(0, ...points.map((p) => p.y))

  return {
    points: points.map((p) => ({ ...p, x: p.x - left, y: p.y - top })),
    width: Math.max(0, ...columns.keys()) - left + step - gap,
    height: Math.max(0, ...points.map((p) => p.y + p.height)) - top,
  }
}
