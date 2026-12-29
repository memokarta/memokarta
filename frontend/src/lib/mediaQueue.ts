import { create } from 'zustand'

const MAX_LOADED_URLS = 2000
const MAX_POSTERS = 400
const MAX_GIF_POSTER_EDGE = 640
const MAX_VIDEO_POSTER_EDGE = 480
const GIF_POSTER_TIMEOUT_MS = 15000
const VIDEO_POSTER_TIMEOUT_MS = 4000

const loadedAssets = new Set<string>()
const posterCache = new Map<string, string>()
const inflightPosters = new Map<string, Promise<string | null>>()

export function isAssetLoaded(src?: string) {
  return Boolean(src && loadedAssets.has(src))
}

export function rememberLoadedAsset(src?: string) {
  if (!src) return
  if (loadedAssets.has(src)) {
    loadedAssets.delete(src)
  } else if (loadedAssets.size >= MAX_LOADED_URLS) {
    const oldest = loadedAssets.values().next().value

    if (oldest) loadedAssets.delete(oldest)
  }

  loadedAssets.add(src)
}

export function forgetLoadedAsset(src?: string) {
  if (src) loadedAssets.delete(src)
}

export function getCachedPoster(key: string) {
  const existing = posterCache.get(key)

  if (!existing) return undefined

  // Refresh LRU order.
  posterCache.delete(key)
  posterCache.set(key, existing)

  return existing
}

function setCachedPoster(key: string, url: string) {
  const previous = posterCache.get(key)

  if (previous && previous !== url) {
    URL.revokeObjectURL(previous)
    posterCache.delete(key)
  } else if (posterCache.size >= MAX_POSTERS && !posterCache.has(key)) {
    const oldest = posterCache.entries().next().value

    if (oldest) {
      URL.revokeObjectURL(oldest[1])
      posterCache.delete(oldest[0])
    }
  }

  posterCache.set(key, url)
}

export function clearPosterCache() {
  for (const url of posterCache.values()) {
    URL.revokeObjectURL(url)
  }

  posterCache.clear()
  inflightPosters.clear()
  loadedAssets.clear()
}

type Waiter = {
  resolve: (release: () => void) => void
  reject: (reason?: unknown) => void
  cleanup?: () => void
}

export class ConcurrencyQueue {
  private active = 0
  private readonly waiters: Waiter[] = []
  private readonly limit: number

  constructor(limit: number) {
    this.limit = Math.max(1, limit)
  }

  private makeReleaser() {
    let released = false

    return () => {
      if (released) return
      released = true
      this.active = Math.max(0, this.active - 1)
      this.pump()
    }
  }

  private pump() {
    while (this.active < this.limit && this.waiters.length > 0) {
      const next = this.waiters.shift()!

      next.cleanup?.()
      this.active += 1
      next.resolve(this.makeReleaser())
    }
  }

  acquire(signal?: AbortSignal): Promise<() => void> {
    if (signal?.aborted) {
      return Promise.reject(new DOMException('Aborted', 'AbortError'))
    }

    if (this.active < this.limit) {
      this.active += 1

      return Promise.resolve(this.makeReleaser())
    }

    return new Promise<() => void>((resolve, reject) => {
      const waiter: Waiter = { resolve, reject }

      if (signal) {
        const onAbort = () => {
          const index = this.waiters.indexOf(waiter)

          if (index >= 0) this.waiters.splice(index, 1)
          reject(new DOMException('Aborted', 'AbortError'))
        }

        signal.addEventListener('abort', onAbort, { once: true })
        waiter.cleanup = () => signal.removeEventListener('abort', onAbort)
      }

      this.waiters.push(waiter)
    })
  }
}

function defaultImageConcurrency() {
  if (
    typeof window !== 'undefined' &&
    window.matchMedia?.('(max-width: 719px), (pointer: coarse)').matches
  ) {
    return 6
  }

  return 10
}

export const imageQueue = new ConcurrencyQueue(defaultImageConcurrency())
export const videoPosterQueue = new ConcurrencyQueue(2)

function scaledSize(width: number, height: number, maxEdge: number) {
  const longest = Math.max(width, height)

  if (!longest || longest <= maxEdge) {
    return { width: Math.max(1, width), height: Math.max(1, height) }
  }

  const ratio = maxEdge / longest

  return {
    width: Math.max(1, Math.round(width * ratio)),
    height: Math.max(1, Math.round(height * ratio)),
  }
}

function canvasToBlobUrl(
  canvas: HTMLCanvasElement,
  mime: string,
  quality: number,
): Promise<string | null> {
  return new Promise((resolve) => {
    if (typeof canvas.toBlob !== 'function') {
      resolve(null)

      return
    }

    canvas.toBlob(
      (blob) => {
        if (blob) {
          resolve(URL.createObjectURL(blob))

          return
        }

        // Fallback to PNG if the requested mime type is unsupported.
        if (mime !== 'image/png') {
          canvas.toBlob((fallback) => {
            resolve(fallback ? URL.createObjectURL(fallback) : null)
          }, 'image/png')
        } else {
          resolve(null)
        }
      },
      mime,
      quality,
    )
  })
}

export function extractGifPoster(
  src: string,
  signal?: AbortSignal,
): Promise<string | null> {
  const key = 'gif:' + src
  const cached = getCachedPoster(key)

  if (cached) return Promise.resolve(cached)

  const existing = inflightPosters.get(key)

  if (existing) return existing

  const task = (async (): Promise<string | null> => {
    let release: (() => void) | undefined

    try {
      release = await imageQueue.acquire(signal)

      const img = new Image()

      img.decoding = 'async'

      const loaded = await new Promise<boolean>((resolve) => {
        let settled = false
        const finish = (ok: boolean) => {
          if (settled) return
          settled = true
          window.clearTimeout(timer)
          signal?.removeEventListener('abort', onAbort)
          resolve(ok)
        }
        const onAbort = () => finish(false)
        const timer = window.setTimeout(
          () => finish(false),
          GIF_POSTER_TIMEOUT_MS,
        )

        if (signal?.aborted) {
          finish(false)

          return
        }

        signal?.addEventListener('abort', onAbort, { once: true })
        img.onload = () => finish(true)
        img.onerror = () => finish(false)
        img.src = src
      })

      if (!loaded || !img.naturalWidth || !img.naturalHeight) return null

      rememberLoadedAsset(src)

      const { width, height } = scaledSize(
        img.naturalWidth,
        img.naturalHeight,
        MAX_GIF_POSTER_EDGE,
      )
      const canvas = document.createElement('canvas')

      canvas.width = width
      canvas.height = height

      const ctx = canvas.getContext('2d')

      if (!ctx) return null

      ctx.drawImage(img, 0, 0, width, height)

      const url = await canvasToBlobUrl(canvas, 'image/webp', 0.85)

      if (url) setCachedPoster(key, url)

      return url
    } catch {
      return null
    } finally {
      release?.()
      inflightPosters.delete(key)
    }
  })()

  inflightPosters.set(key, task)

  return task
}

export function extractVideoPoster(
  src: string,
  signal?: AbortSignal,
): Promise<string | null> {
  const key = 'video:' + src
  const cached = getCachedPoster(key)

  if (cached) return Promise.resolve(cached)

  const existing = inflightPosters.get(key)

  if (existing) return existing

  const task = (async (): Promise<string | null> => {
    let release: (() => void) | undefined

    try {
      release = await videoPosterQueue.acquire(signal)

      const video = document.createElement('video')

      video.muted = true
      video.playsInline = true
      // Use preload="auto" on this strictly bounded extractor so mobile browsers
      // actually fetch frame 0 instead of stalling at HAVE_METADATA until timeout.
      video.preload = 'auto'

      try {
        const ready = await new Promise<boolean>((resolve) => {
          let settled = false
          const finish = (ok: boolean) => {
            if (settled) return
            settled = true
            window.clearTimeout(timer)
            signal?.removeEventListener('abort', onAbort)
            resolve(ok)
          }
          const onAbort = () => finish(false)
          const timer = window.setTimeout(
            () => finish(false),
            VIDEO_POSTER_TIMEOUT_MS,
          )

          if (signal?.aborted) {
            finish(false)

            return
          }

          signal?.addEventListener('abort', onAbort, { once: true })

          const capture = () => {
            if (video.videoWidth > 0 && video.videoHeight > 0) {
              finish(true)
            } else {
              finish(false)
            }
          }

          video.addEventListener('loadeddata', capture, { once: true })
          video.addEventListener('seeked', capture, { once: true })
          video.addEventListener(
            'loadedmetadata',
            () => {
              if (video.readyState >= 2 && video.videoWidth > 0) {
                finish(true)

                return
              }

              // Nudge past t=0 so browsers decode the first video frame.
              if (Number.isFinite(video.duration) && video.duration > 0) {
                try {
                  video.currentTime = Math.min(0.05, video.duration * 0.05)
                } catch {
                  // Ignore seek errors on unseekable streams.
                }
              }
            },
            { once: true },
          )
          video.addEventListener('error', () => finish(false), { once: true })
          video.src = src
          video.load()
        })

        if (!ready || !video.videoWidth || !video.videoHeight) return null

        const { width, height } = scaledSize(
          video.videoWidth,
          video.videoHeight,
          MAX_VIDEO_POSTER_EDGE,
        )
        const canvas = document.createElement('canvas')

        canvas.width = width
        canvas.height = height

        const ctx = canvas.getContext('2d')

        if (!ctx) return null

        ctx.drawImage(video, 0, 0, width, height)

        const url = await canvasToBlobUrl(canvas, 'image/jpeg', 0.78)

        if (url) setCachedPoster(key, url)

        return url
      } finally {
        // Release the browser's WebMediaPlayer slot immediately.
        video.pause()
        video.removeAttribute('src')
        video.load()
      }
    } catch {
      return null
    } finally {
      release?.()
      inflightPosters.delete(key)
    }
  })()

  inflightPosters.set(key, task)

  return task
}

export const useActiveVideo = create<{
  activeId: string | null
  setActive: (id: string | null) => void
}>((set) => ({
  activeId: null,
  setActive: (activeId) => set({ activeId }),
}))
