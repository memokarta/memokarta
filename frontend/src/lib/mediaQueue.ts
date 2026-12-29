import { create } from 'zustand'

const MAX_LOADED_URLS = 2000
const MAX_POSTERS = 400
const MAX_GIF_POSTER_EDGE = 640
const MAX_VIDEO_POSTER_EDGE = 480
const GIF_POSTER_TIMEOUT_MS = 15000
const VIDEO_POSTER_TIMEOUT_MS = 6000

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

export function analyzeFramePixels(data: Uint8ClampedArray): {
  hasPixels: boolean
  isDark: boolean
} {
  if (!data.length) return { hasPixels: false, isDark: true }

  const totalPixels = data.length / 4
  const step = Math.max(1, Math.floor(totalPixels / 64))
  let hasPixels = false
  let maxLuma = 0

  for (let p = 0; p < totalPixels; p += step) {
    const i = p * 4
    const alpha = data[i + 3]

    if (alpha > 0) {
      hasPixels = true
      const luma = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]

      if (luma > maxLuma) maxLuma = luma
    }
  }

  return { hasPixels, isDark: maxLuma < 12 }
}

function waitVideoEvent(
  video: HTMLVideoElement,
  events: string[],
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false
    const finish = (ok: boolean) => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      video.removeEventListener('error', onError)
      for (const name of events) {
        video.removeEventListener(name, onReady)
      }
      resolve(ok)
    }
    const onAbort = () => finish(false)
    const onError = () => finish(false)
    const onReady = () => finish(true)
    const timer = window.setTimeout(() => finish(false), timeoutMs)

    if (signal?.aborted) {
      finish(false)

      return
    }

    signal?.addEventListener('abort', onAbort, { once: true })
    video.addEventListener('error', onError, { once: true })
    for (const name of events) {
      video.addEventListener(name, onReady, { once: true })
    }
  })
}

function waitDecodedFrame(video: HTMLVideoElement, timeoutMs: number): Promise<void> {
  return new Promise((resolve) => {
    let settled = false
    const done = () => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      resolve()
    }
    const timer = window.setTimeout(done, timeoutMs)
    const rvfc = (
      video as HTMLVideoElement & {
        requestVideoFrameCallback?: (cb: () => void) => number
      }
    ).requestVideoFrameCallback

    if (typeof rvfc === 'function') {
      rvfc.call(video, done)
    } else {
      window.setTimeout(done, Math.min(140, timeoutMs))
    }
  })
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

      if (signal?.aborted) return null

      const video = document.createElement('video')

      video.muted = true
      video.playsInline = true
      video.preload = 'auto'

      try {
        const metaPromise = waitVideoEvent(
          video,
          ['loadedmetadata'],
          VIDEO_POSTER_TIMEOUT_MS,
          signal,
        )

        video.src = src
        video.load()

        const gotMeta = await metaPromise

        if (!gotMeta || !video.videoWidth || !video.videoHeight || signal?.aborted) {
          return null
        }

        const duration =
          Number.isFinite(video.duration) && video.duration > 0
            ? video.duration
            : 0

        const seekTo = async (target: number) => {
          const wait = waitVideoEvent(
            video,
            ['seeked'],
            Math.min(2500, VIDEO_POSTER_TIMEOUT_MS),
            signal,
          )

          try {
            video.currentTime = target
          } catch {
            return false
          }

          return wait
        }

        // Seek past t=0 (often a black intro frame) when duration is known.
        if (duration > 0.2) {
          await seekTo(Math.min(1.0, duration * 0.15))
        } else if (video.readyState < 2) {
          await waitVideoEvent(
            video,
            ['loadeddata', 'canplay'],
            Math.min(2500, VIDEO_POSTER_TIMEOUT_MS),
            signal,
          )
        }

        if (signal?.aborted) return null

        const { width, height } = scaledSize(
          video.videoWidth,
          video.videoHeight,
          MAX_VIDEO_POSTER_EDGE,
        )
        const canvas = document.createElement('canvas')

        canvas.width = width
        canvas.height = height

        const ctx = canvas.getContext('2d', { willReadFrequently: true })

        if (!ctx) return null

        const sample = () => {
          ctx.clearRect(0, 0, width, height)
          ctx.drawImage(video, 0, 0, width, height)

          return analyzeFramePixels(
            ctx.getImageData(0, 0, width, height).data,
          )
        }

        let frame = sample()

        // Mobile decoders often leave a detached paused <video> frame blank
        // (alpha=0) until play() nudges the hardware decoder to produce a frame.
        if (!frame.hasPixels && !signal?.aborted) {
          try {
            await video.play()
            await waitDecodedFrame(video, 600)
          } catch {
            // Ignore autoplay errors in restricted contexts.
          } finally {
            video.pause()
          }

          frame = sample()
        }

        // If the first frame is still solid black (fade-in), sample deeper in.
        if (frame.hasPixels && frame.isDark && duration > 1.5 && !signal?.aborted) {
          await seekTo(Math.min(3.0, duration * 0.35))
          const second = sample()

          if (second.hasPixels) frame = second
        }

        if (!frame.hasPixels) return null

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
