export async function selectionPreview(placements: string[]) {
  const canvas = document.querySelector<HTMLElement>('.react-flow')

  if (!canvas) throw new Error('board unavailable')

  const selected = new Set(placements)
  const boxes = Array.from(
    canvas.querySelectorAll<HTMLElement>('.react-flow__node'),
  )
    .filter((node) => selected.has(node.dataset.id!))
    .map((node) => node.getBoundingClientRect())

  const left = Math.max(0, Math.min(...boxes.map((rect) => rect.left)) - 24)
  const right = Math.min(
    innerWidth,
    Math.max(...boxes.map((rect) => rect.right)) + 24,
  )
  const top = Math.max(0, Math.min(...boxes.map((rect) => rect.top)) - 24)
  const bottom = Math.min(
    innerHeight,
    Math.max(...boxes.map((rect) => rect.bottom)) + 24,
  )

  if (left >= right || top >= bottom)
    throw new Error('selection outside viewport')

  const { domToCanvas } = await import('modern-screenshot')
  const scale = Math.min(2, 3200 / Math.max(innerWidth, innerHeight))
  const shot = await domToCanvas(canvas, {
    scale,
    backgroundColor: getComputedStyle(canvas).backgroundColor,
    features: { restoreScrollPosition: true },
    filter: (node) => {
      if (!(node instanceof HTMLElement)) return true
      if (node.matches('.react-flow__node'))
        return selected.has(node.dataset.id!)

      return !node.matches(
        '.peer,.branch,.react-flow__resize-control,.react-flow__handle,.react-flow__selection',
      )
    },
  })
  const crop = document.createElement('canvas')
  crop.width = Math.round((right - left) * scale)
  crop.height = Math.round((bottom - top) * scale)
  crop.getContext('2d')!.drawImage(shot, -left * scale, -top * scale)

  return crop.toDataURL('image/png')
}
