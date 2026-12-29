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
  const releaseRef = useRef<(() => void) | null>(null)
  const retryTimerRef = useRef<number | undefined>(undefined)

  const releaseSlot = () => {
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
      key={attempt}
      src={activeSrc}
      loading={loading}
      decoding={decoding}
      className={className + (ready ? '' : ' shimmer')}
      aria-busy={!ready}
      onLoad={() => {
        releaseSlot()
        if (activeSrc && !activeSrc.startsWith('blob:')) {
          rememberLoadedAsset(activeSrc)
        }
        setState('ready')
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
