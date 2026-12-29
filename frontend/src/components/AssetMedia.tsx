import { useEffect, useId, useRef, useState } from 'react'
import { Film, Play, Volume2, VolumeX } from 'lucide-react'
import type { Item } from '@/gen/mind/v1/board_pb'
import { fileUrl } from '@/lib/api'
import { useText } from '@/lib/locale'
import { mediaKind } from '@/lib/media'
import {
  extractVideoPoster,
  getCachedPoster,
  useActiveVideo,
} from '@/lib/mediaQueue'
import { warn } from '@/lib/notice'

type Props = {
  item: Item
  share?: string
  hoverPlay?: boolean
}

export function AssetMedia({ item, share, hoverPlay = false }: Props) {
  const kind = mediaKind(item)

  if (!kind) return null

  const src = fileUrl(item.assetId, share)

  if (kind === 'video' && hoverPlay) {
    return (
      <HoverVideoPlayer
        key={src}
        src={src}
        label={item.content?.title}
      />
    )
  }

  return (
    <MediaPlayer
      key={src}
      kind={kind}
      src={src}
      label={item.content?.title}
    />
  )
}

function HoverVideoPlayer({
  src,
  label,
}: {
  src: string
  label?: string
}) {
  const t = useText()
  const id = useId()
  const activeId = useActiveVideo((state) => state.activeId)
  const setActive = useActiveVideo((state) => state.setActive)
  const [hovered, setHovered] = useState(false)
  const [muted, setMuted] = useState(true)
  const [failed, setFailed] = useState(false)
  const [videoReady, setVideoReady] = useState(false)
  const [extracted, setExtracted] = useState<{
    src: string
    url: string | null
  } | null>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const [inView, setInView] = useState(
    () => typeof IntersectionObserver === 'undefined',
  )
  const playing = hovered || activeId === id
  const cachedPoster = getCachedPoster('video:' + src)
  const poster =
    cachedPoster ?? (extracted && extracted.src === src ? extracted.url : null)
  const posterDone = Boolean(cachedPoster) || extracted?.src === src

  useEffect(() => {
    const el = containerRef.current

    if (!el || typeof IntersectionObserver === 'undefined') return

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setInView(true)
          observer.disconnect()
        }
      },
      { rootMargin: '200px' },
    )

    observer.observe(el)

    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (cachedPoster || !inView) return

    const controller = new AbortController()
    let mounted = true

    void extractVideoPoster(src, controller.signal).then((url) => {
      if (!mounted) return
      setExtracted({ src, url })
    })

    return () => {
      mounted = false
      controller.abort()
    }
  }, [src, cachedPoster, inView])

  useEffect(() => {
    const video = videoRef.current

    if (!playing || !video) return

    void video.play().catch(() => {})

    return () => {
      // Immediately release the browser's WebMediaPlayer slot when unmounting.
      video.pause()
      video.removeAttribute('src')
      video.load()
    }
  }, [playing, src])

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.muted = muted
    }
  }, [muted])

  useEffect(
    () => () => {
      if (useActiveVideo.getState().activeId === id) {
        setActive(null)
      }
    },
    [id, setActive],
  )

  if (failed) {
    return (
      <a
        className="nodrag truncate underline"
        href={src}
        download={label || true}
        onClick={(event) => event.stopPropagation()}
      >
        {t('Download file', 'Скачать файл')}
      </a>
    )
  }

  return (
    <div
      ref={containerRef}
      className="hover-video"
      data-playing={playing || undefined}
      onPointerEnter={(event) => {
        if (event.pointerType !== 'touch') {
          setHovered(true)
        }
      }}
      onPointerLeave={(event) => {
        if (event.pointerType !== 'touch') {
          setHovered(false)
          setVideoReady(false)
        }
      }}
    >
      {playing ? (
        <>
          <video
            ref={videoRef}
            className={videoReady || poster ? undefined : 'shimmer'}
            draggable={false}
            aria-label={label || t('Media player', 'Медиаплеер')}
            aria-busy={!videoReady}
            autoPlay
            muted={muted}
            loop
            playsInline
            poster={poster ?? undefined}
            preload="auto"
            src={src}
            onLoadedMetadata={() => setVideoReady(true)}
            onCanPlay={() => setVideoReady(true)}
            onClick={(event) => {
              if (activeId === id) {
                event.stopPropagation()
                setActive(null)
              }
            }}
            onError={() => {
              setFailed(true)
              setHovered(false)
              if (activeId === id) setActive(null)
              warn(
                t(
                  'Cannot play this file. You can still download it.',
                  'Не удалось воспроизвести файл. Его можно скачать.',
                ),
              )
            }}
          />
          <button
            type="button"
            className="media-mute nodrag"
            aria-label={
              muted
                ? t('Unmute video', 'Включить звук')
                : t('Mute video', 'Выключить звук')
            }
            onClick={(event) => {
              event.stopPropagation()
              setMuted((current) => !current)
            }}
          >
            {muted ? <VolumeX size={14} /> : <Volume2 size={14} />}
          </button>
        </>
      ) : (
        <>
          {poster ? (
            <img
              className="hover-video-poster"
              src={poster}
              alt={label || t('Video preview', 'Превью видео')}
              draggable={false}
              aria-busy="false"
            />
          ) : !posterDone ? (
            <div
              className="hover-video-poster shimmer"
              aria-busy="true"
              aria-label={label || t('Video preview', 'Превью видео')}
            />
          ) : (
            <div
              className="hover-video-fallback"
              aria-label={label || t('Video preview', 'Превью видео')}
            >
              <Film size={24} />
            </div>
          )}
          <button
            type="button"
            className="media-play-badge nodrag"
            aria-label={t('Play video', 'Воспроизвести видео')}
            onClick={(event) => {
              event.stopPropagation()
              setActive(activeId === id ? null : id)
            }}
          >
            <Play size={14} fill="currentColor" />
          </button>
        </>
      )}
    </div>
  )
}

export function MediaPlayer({
  kind: Element,
  src,
  label,
}: {
  kind: 'audio' | 'video'
  src: string
  label?: string
}) {
  const t = useText()
  const [failed, setFailed] = useState(false)
  const [ready, setReady] = useState(false)

  if (failed) {
    return (
      <a
        className="nodrag truncate underline"
        href={src}
        download={label || true}
        onClick={(event) => event.stopPropagation()}
      >
        {t('Download file', 'Скачать файл')}
      </a>
    )
  }

  return (
    <Element
      className={'nodrag nopan w-full max-h-[65dvh]' + (ready ? '' : ' shimmer')}
      aria-label={label || t('Media player', 'Медиаплеер')}
      aria-busy={!ready}
      controls
      playsInline
      preload="metadata"
      src={src}
      onLoadedMetadata={() => setReady(true)}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
      onError={() => {
        setFailed(true)
        warn(
          t(
            'Cannot play this file. You can still download it.',
            'Не удалось воспроизвести файл. Его можно скачать.',
          ),
        )
      }}
    />
  )
}
