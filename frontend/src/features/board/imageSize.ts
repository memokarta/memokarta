const defaultEdge = 300
const minEdge = 24
const maxEdge = 50_000

// Place the entire image at its native ratio inside the layout's size limits.
export function imageSize(width: number, height: number) {
  const scale = Math.max(
    defaultEdge / Math.max(width, height),
    minEdge / Math.min(width, height),
  )

  return {
    width: Math.min(maxEdge, width * scale),
    height: Math.min(maxEdge, height * scale),
  }
}

export async function measureImage(source: File | string) {
  const url = typeof source === 'string' ? source : URL.createObjectURL(source)

  try {
    const image = new Image()

    image.src = url
    await image.decode()

    return imageSize(image.naturalWidth, image.naturalHeight)
  } finally {
    if (typeof source !== 'string') URL.revokeObjectURL(url)
  }
}
