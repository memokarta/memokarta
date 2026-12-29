import { useEffect, useRef, useState, type ComponentProps } from 'react'
import { RefreshCw } from 'lucide-react'
import { useText } from '@/lib/locale'
import { warn } from '@/lib/notice'
import {
  extractGifPoster,
  forgetLoadedAsset,
  getCachedPoster,
  imageQueue,
  isAssetLoaded,
  rememberLoadedAsset,
} from '@/lib/mediaQueue'

const MAX_AUTO_RETRIES = 2
const RETRY_DELAYS_MS = [700, 1800]
const SLOT_TIMEOUT_MS = 15000

type AssetImageProps = ComponentProps<'img'> & {
  // When true (e.g. idle GIF cards on the canvas), render a static first-frame
  // poster instead of decoding/animating every frame continuously.
  paused?: boolean
}

export function AssetImage({
  className = '',
  loading = 'lazy',
  decoding = 'async',
  src,
  paused = false,
  onLoad,
  ...props
}: AssetImageProps) {
  const t = useText()
  const [attempt, setAttempt] = useState(0)
  const [extracted, setExtracted] = useState<{
    src: string
    url: string | null
  } | null>(null)
  const [grantedKey, setGrantedKey] = useState<string | null>(null)
  const [state, setState] = useState<'pending' | 'ready' | 'error'>(() =>
    src && (isAssetLoaded(src) || (paused && getCachedPoster('gif:' + src)))
      ? 'ready'
      : 'pending',
  )
  const imgRef = useRef<HTMLImageElement>(null)
  const releaseRef = useRef<(() => void) | null>(null)
  const slotTimerRef = useRef<number | undefined>(undefined)
  const retryTimerRef = useRef<number | undefined>(undefined)

  const releaseSlot = () => {
    window.clearTimeout(slotTimerRef.current)
    slotTimerRef.current = undefined
    if (releaseRef.current) {
      releaseRef.current()
      releaseRef.current = null
    }
  }

  const cachedPoster = paused && src ? getCachedPoster('gif:' + src) : undefined
  const poster =
    cachedPoster ?? (extracted && extracted.src === src ? extracted.url : null)
  const posterDone = Boolean(cachedPoster) || extracted?.src === src

  // Extract a static first-frame poster for paused animated images (GIFs).
  useEffect(() => {
    if (!paused || !src || cachedPoster) return

    const controller = new AbortController()
    let active = true

    void extractGifPoster(src, controller.signal).then((url) => {
      if (!active) return
      setExtracted({ src, url })
      if (url) setState('ready')
    })

    return () => {
      active = false
      controller.abort()
    }
  }, [paused, src, cachedPoster, attempt])

  // Acquire a concurrency slot before fetching uncached images so boards with
  // 100+ media cards do not flood the network or browser decoder at once.
  const activeSrc = paused && poster ? poster : src
  const needsLiveFetch = Boolean(
    activeSrc &&
      state !== 'error' &&
      (!paused || (posterDone && !poster)) &&
      !isAssetLoaded(activeSrc) &&
      !activeSrc.startsWith('blob:'),
  )
  const slotKey = activeSrc ? `${activeSrc}#${attempt}` : ''
  const slotGranted = !needsLiveFetch || grantedKey === slotKey

  useEffect(() => {
    if (!needsLiveFetch || !slotKey) return

    const controller = new AbortController()
    let active = true

    imageQueue
      .acquire(controller.signal)
      .then((release) => {
        if (!active) {
          release()

          return
        }

        releaseRef.current = release
        slotTimerRef.current = window.setTimeout(releaseSlot, SLOT_TIMEOUT_MS)
        setGrantedKey(slotKey)
      })
      .catch(() => {
        // Aborted before slot granted (unmounted or src changed).
      })

    return () => {
      active = false
      controller.abort()
      releaseSlot()
    }
  }, [needsLiveFetch, slotKey])

  useEffect(() => {
    const img = imgRef.current

    if (!slotGranted || !img || !activeSrc) return

    if (img.complete) {
      releaseSlot()
      if (img.naturalWidth > 0 && !activeSrc.startsWith('blob:')) {
        rememberLoadedAsset(activeSrc)
      }
    }
  }, [slotGranted, activeSrc, attempt])

  useEffect(
    () => () => {
      window.clearTimeout(retryTimerRef.current)
      releaseSlot()
    },
    [],
  )

  if (state === 'error') {
    return (
      <button
        type="button"
        className="asset-retry nodrag"
        aria-label={t('Retry image', 'Повторить попытку')}
        onClick={() => {
          setAttempt(0)
          setState('pending')
        }}
      >
        <RefreshCw size={18} />
      </button>
    )
  }

  // While waiting for a GIF poster or a concurrency slot, show a lightweight
  // shimmer placeholder without firing an img request yet.
  const waiting = (paused && !posterDone) || !slotGranted

  if (waiting) {
    return (
      <img
        {...props}
        src={undefined}
        loading={loading}
        decoding={decoding}
        className={className + ' shimmer'}
        aria-busy="true"
      />
    )
  }

  const ready =
    state === 'ready' ||
    Boolean(paused && poster) ||
    Boolean(activeSrc && isAssetLoaded(activeSrc))

  return (
    <img
      {...props}
      ref={imgRef}
      key={attempt}
      src={activeSrc}
      // Never use native lazy loading while holding an imageQueue slot; off-screen
      // deferred images would never fire onLoad/onError and would starve the queue.
      loading={needsLiveFetch ? 'eager' : loading}
      decoding={decoding}
      className={className + (ready ? '' : ' shimmer')}
      aria-busy={!ready}
      onLoad={(event) => {
        releaseSlot()
        if (activeSrc && !activeSrc.startsWith('blob:')) {
          rememberLoadedAsset(activeSrc)
        }
        setState('ready')
        onLoad?.(event)
      }}
      onError={() => {
        releaseSlot()
        if (src) forgetLoadedAsset(src)

        if (attempt < MAX_AUTO_RETRIES) {
          const delay = RETRY_DELAYS_MS[attempt] ?? 1800

          retryTimerRef.current = window.setTimeout(() => {
            setAttempt((count) => count + 1)
          }, delay)

          return
        }

        setState('error')
        warn(
          t('Could not display the image.', 'Не удалось показать изображение.'),
        )
      }}
    />
  )
}
