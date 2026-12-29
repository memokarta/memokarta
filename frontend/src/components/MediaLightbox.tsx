import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { createPortal } from 'react-dom'
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Pause,
  Play,
  RotateCcw,
  SlidersHorizontal,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import type { Item } from '@/gen/mind/v1/board_pb'
import { fileUrl } from '@/lib/api'
import { useText } from '@/lib/locale'
import { isGif, mediaKind } from '@/lib/media'
import { useActiveVideo } from '@/lib/mediaQueue'
import { warn } from '@/lib/notice'
import { title } from '@/features/board/model'
import { AssetImage } from './AssetImage'
import {
  DEFAULT_TRANSFORM,
  MAX_LIGHTBOX_SCALE,
  MIN_LIGHTBOX_SCALE,
  pointerDistance,
  pointerMidpoint,
  stepZoom,
  zoomAtPoint,
  type LightboxTransform,
} from './mediaLightboxMath'
import './media-lightbox.css'

type Props = {
  items: Item[]
  activeId: string
  share?: string
  onChange: (id: string) => void
  onClose: () => void
  onInspect?: (id: string) => void
}

const DOUBLE_TAP_MS = 280
const SWIPE_THRESHOLD = 64
const VIDEO_CONTROLS_GUARD_PX = 56

export function MediaLightbox({
  items,
  activeId,
  share,
  onChange,
  onClose,
  onInspect,
}: Props) {
  const t = useText()
  const index = useMemo(
    () => Math.max(0, items.findIndex((entry) => entry.id === activeId)),
    [items, activeId],
  )
  const item = items[index]
  const [transform, setTransform] = useState<LightboxTransform>(DEFAULT_TRANSFORM)
  const [dragging, setDragging] = useState(false)
  const [gifPaused, setGifPaused] = useState(false)
  const [videoFailed, setVideoFailed] = useState(false)
  const stageRef = useRef<HTMLDivElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const dragState = useRef<{
    pointerId: number
    startX: number
    startY: number
    originX: number
    originY: number
    moved: boolean
  } | null>(null)
  const pinchState = useRef<{
    distance: number
    midX: number
    midY: number
  } | null>(null)
  const lastTapRef = useRef<{ time: number; x: number; y: number } | null>(null)
  const transformRef = useRef(transform)

  useEffect(() => {
    transformRef.current = transform
  }, [transform])

  const hasPrev = items.length > 1
  const hasNext = items.length > 1

  const step = useCallback(
    (delta: -1 | 1) => {
      if (items.length <= 1) return

      const nextIndex = (index + delta + items.length) % items.length

      setTransform(DEFAULT_TRANSFORM)
      setGifPaused(false)
      setVideoFailed(false)
      onChange(items[nextIndex].id)
    },
    [index, items, onChange],
  )

  const resetTransform = useCallback(() => {
    setTransform(DEFAULT_TRANSFORM)
  }, [])

  const zoomBy = useCallback((direction: 'in' | 'out') => {
    setTransform((current) => {
      const nextScale = stepZoom(current.scale, direction)

      if (nextScale <= 1) return { scale: nextScale, x: 0, y: 0 }

      const ratio = nextScale / current.scale

      return {
        scale: nextScale,
        x: current.x * ratio,
        y: current.y * ratio,
      }
    })
  }, [])

  // Pause any card-level tap-playing video when entering the lightbox.
  useEffect(() => {
    useActiveVideo.getState().setActive(null)
  }, [])

  // Release WebMediaPlayer on item change or unmount so audio stops immediately.
  useEffect(() => {
    const video = videoRef.current

    return () => {
      if (!video) return
      video.pause()
      video.removeAttribute('src')
      video.load()
    }
  }, [item?.id])

  // Lock background scrolling while lightbox is open.
  useEffect(() => {
    const previous = document.body.style.overflow

    document.body.style.overflow = 'hidden'

    return () => {
      document.body.style.overflow = previous
    }
  }, [])

  // Non-passive wheel listener for smooth cursor-centered zoom & trackpad pinch.
  useEffect(() => {
    const stage = stageRef.current

    if (!stage) return

    function onWheel(event: WheelEvent) {
      event.preventDefault()

      const rect = stage!.getBoundingClientRect()
      const centerX = rect.left + rect.width / 2
      const centerY = rect.top + rect.height / 2
      // Normalize trackpad pinch (ctrlKey) and mouse wheel delta.
      const intensity = event.ctrlKey ? 0.01 : 0.0022
      const delta = -event.deltaY * intensity
      const factor = Math.exp(delta)

      setTransform((current) =>
        zoomAtPoint(
          current,
          current.scale * factor,
          event.clientX,
          event.clientY,
          centerX,
          centerY,
        ),
      )
    }

    stage.addEventListener('wheel', onWheel, { passive: false })

    return () => stage.removeEventListener('wheel', onWheel)
  }, [])

  const isVideo = item ? mediaKind(item) === 'video' : false
  const isGifItem = item ? isGif(item) : false

  // Keyboard shortcuts while open.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.metaKey || event.ctrlKey || event.altKey) return

      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        onClose()
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault()
        step(-1)
      } else if (event.key === 'ArrowRight') {
        event.preventDefault()
        step(1)
      } else if (event.key === '+' || event.key === '=') {
        event.preventDefault()
        zoomBy('in')
      } else if (event.key === '-' || event.key === '_') {
        event.preventDefault()
        zoomBy('out')
      } else if (event.key === '0') {
        event.preventDefault()
        resetTransform()
      } else if (event.key === ' ') {
        if (isVideo && videoRef.current) {
          // Let native focused video handle Space; otherwise toggle playback.
          if (document.activeElement !== videoRef.current) {
            event.preventDefault()
            if (videoRef.current.paused) void videoRef.current.play().catch(() => {})
            else videoRef.current.pause()
          }
        } else if (isGifItem) {
          event.preventDefault()
          setGifPaused((paused) => !paused)
        }
      }
    }

    window.addEventListener('keydown', onKeyDown, true)

    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [isGifItem, isVideo, onClose, resetTransform, step, zoomBy])

  if (!item) return null

  const label = title(item, t)
  const src = fileUrl(item.assetId, share)

  function isVideoControlsArea(event: ReactPointerEvent<HTMLDivElement>) {
    if (!isVideo || !videoRef.current) return false

    const target = event.target as HTMLElement

    if (target !== videoRef.current && !videoRef.current.contains(target)) {
      return false
    }

    const rect = videoRef.current.getBoundingClientRect()

    // Preserve native scrubber/volume/fullscreen interactions along the bottom bar.
    return event.clientY >= rect.bottom - VIDEO_CONTROLS_GUARD_PX
  }

  function toggleDoubleTapZoom(clientX: number, clientY: number) {
    const stage = stageRef.current

    if (!stage) return

    const rect = stage.getBoundingClientRect()
    const centerX = rect.left + rect.width / 2
    const centerY = rect.top + rect.height / 2

    setTransform((current) =>
      current.scale > 1.05
        ? DEFAULT_TRANSFORM
        : zoomAtPoint(current, 2.5, clientX, clientY, centerX, centerY),
    )
  }

  function onPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0 && event.pointerType === 'mouse') return
    if (isVideoControlsArea(event)) return

    const target = event.target as HTMLElement

    if (target.closest('button, a')) return

    pointers.current.set(event.pointerId, {
      x: event.clientX,
      y: event.clientY,
    })

    if (pointers.current.size === 1) {
      event.currentTarget.setPointerCapture(event.pointerId)
      dragState.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        originX: transformRef.current.x,
        originY: transformRef.current.y,
        moved: false,
      }
      pinchState.current = null
      if (transformRef.current.scale > 1) {
        setDragging(true)
      }
    } else if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()]
      const mid = pointerMidpoint(a, b)

      pinchState.current = {
        distance: pointerDistance(a, b),
        midX: mid.x,
        midY: mid.y,
      }
      dragState.current = null
      setDragging(true)
    }
  }

  function onPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    if (!pointers.current.has(event.pointerId)) return

    pointers.current.set(event.pointerId, {
      x: event.clientX,
      y: event.clientY,
    })

    if (pointers.current.size === 2 && pinchState.current && stageRef.current) {
      const [a, b] = [...pointers.current.values()]
      const nextDist = pointerDistance(a, b)
      const nextMid = pointerMidpoint(a, b)
      const rect = stageRef.current.getBoundingClientRect()
      const centerX = rect.left + rect.width / 2
      const centerY = rect.top + rect.height / 2
      const ratio = pinchState.current.distance > 0
        ? nextDist / pinchState.current.distance
        : 1
      const panDx = nextMid.x - pinchState.current.midX
      const panDy = nextMid.y - pinchState.current.midY

      pinchState.current = {
        distance: nextDist,
        midX: nextMid.x,
        midY: nextMid.y,
      }

      setTransform((current) => {
        const zoomed = zoomAtPoint(
          current,
          current.scale * ratio,
          nextMid.x,
          nextMid.y,
          centerX,
          centerY,
        )

        if (zoomed.scale <= 1) return zoomed

        return {
          ...zoomed,
          x: zoomed.x + panDx,
          y: zoomed.y + panDy,
        }
      })

      return
    }

    const drag = dragState.current

    if (!drag || drag.pointerId !== event.pointerId) return

    const dx = event.clientX - drag.startX
    const dy = event.clientY - drag.startY

    if (!drag.moved && Math.hypot(dx, dy) > 4) {
      drag.moved = true
    }

    if (transformRef.current.scale > 1) {
      setTransform((current) => ({
        ...current,
        x: drag.originX + dx,
        y: drag.originY + dy,
      }))
    }
  }

  function onPointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = dragState.current

    pointers.current.delete(event.pointerId)

    if (pointers.current.size < 2) {
      pinchState.current = null
    }

    if (drag && drag.pointerId === event.pointerId) {
      dragState.current = null
      setDragging(false)

      const dx = event.clientX - drag.startX
      const dy = event.clientY - drag.startY

      // Horizontal swipe on touch when not zoomed in navigates between media items.
      if (
        event.pointerType === 'touch' &&
        transformRef.current.scale <= 1.05 &&
        items.length > 1 &&
        Math.abs(dx) > SWIPE_THRESHOLD &&
        Math.abs(dx) > Math.abs(dy) * 1.5
      ) {
        step(dx > 0 ? -1 : 1)
        lastTapRef.current = null

        return
      }

      if (!drag.moved) {
        const target = event.target as HTMLElement

        // Clicking the empty backdrop closes the lightbox when not zoomed in.
        if (target === stageRef.current && transformRef.current.scale <= 1.05) {
          onClose()

          return
        }

        // Double-tap on touch toggles zoom (images/GIFs).
        if (event.pointerType === 'touch' && !isVideo) {
          const now = Date.now()
          const prev = lastTapRef.current

          if (
            prev &&
            now - prev.time < DOUBLE_TAP_MS &&
            Math.hypot(event.clientX - prev.x, event.clientY - prev.y) < 32
          ) {
            lastTapRef.current = null
            toggleDoubleTapZoom(event.clientX, event.clientY)

            return
          }

          lastTapRef.current = { time: now, x: event.clientX, y: event.clientY }
        }
      }
    }
  }

  const zoomPercent = Math.round(transform.scale * 100)
  const isZoomed = transform.scale > 1.01

  return createPortal(
    <div
      className="media-lightbox"
      role="dialog"
      aria-modal="true"
      aria-label={label}
      data-zoomed={isZoomed || undefined}
      data-dragging={dragging || undefined}
    >
      <header className="lightbox-top">
        <div className="lightbox-title-group">
          <span className="lightbox-title truncate" title={label}>
            {label}
          </span>
          {items.length > 1 && (
            <span className="lightbox-counter tabular-nums">
              {index + 1} / {items.length}
            </span>
          )}
        </div>
        <div className="lightbox-actions">
          {onInspect && (
            <button
              type="button"
              className="lightbox-btn"
              aria-label={t('Details', 'Сведения')}
              title={t('Details', 'Сведения')}
              onClick={() => {
                onClose()
                onInspect(item.id)
              }}
            >
              <SlidersHorizontal size={18} />
            </button>
          )}
          <a
            className="lightbox-btn"
            href={src}
            download={item.content?.title || true}
            aria-label={t('Download', 'Скачать')}
            title={t('Download', 'Скачать')}
          >
            <Download size={18} />
          </a>
          <button
            type="button"
            className="lightbox-btn"
            aria-label={t('Close', 'Закрыть')}
            title={t('Close (Esc)', 'Закрыть (Esc)')}
            onClick={onClose}
          >
            <X size={20} />
          </button>
        </div>
      </header>

      <div
        ref={stageRef}
        className="lightbox-stage"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onDoubleClick={(event) => {
          if (isVideo) return
          const target = event.target as HTMLElement

          if (target.closest('button, a')) return

          toggleDoubleTapZoom(event.clientX, event.clientY)
        }}
      >
        <div
          className="lightbox-content"
          style={{
            transform: `translate3d(${transform.x}px, ${transform.y}px, 0) scale(${transform.scale})`,
          }}
        >
          {isVideo ? (
            videoFailed ? (
              <a
                className="lightbox-download-fallback"
                href={src}
                download={item.content?.title || true}
              >
                {t('Download file', 'Скачать файл')}
              </a>
            ) : (
              <video
                key={item.id}
                ref={videoRef}
                className="lightbox-media"
                src={src}
                controls
                autoPlay
                playsInline
                preload="auto"
                aria-label={label}
                onError={() => {
                  setVideoFailed(true)
                  warn(
                    t(
                      'Cannot play this file. You can still download it.',
                      'Не удалось воспроизвести файл. Его можно скачать.',
                    ),
                  )
                }}
              />
            )
          ) : (
            <AssetImage
              key={item.id}
              className="lightbox-media"
              src={src}
              alt={label}
              draggable={false}
              paused={isGifItem && gifPaused}
            />
          )}
        </div>

        {hasPrev && (
          <button
            type="button"
            className="lightbox-nav lightbox-prev"
            aria-label={t('Previous media', 'Предыдущий файл')}
            onClick={(event) => {
              event.stopPropagation()
              step(-1)
            }}
          >
            <ChevronLeft size={24} />
          </button>
        )}
        {hasNext && (
          <button
            type="button"
            className="lightbox-nav lightbox-next"
            aria-label={t('Next media', 'Следующий файл')}
            onClick={(event) => {
              event.stopPropagation()
              step(1)
            }}
          >
            <ChevronRight size={24} />
          </button>
        )}
      </div>

      <footer className="lightbox-bottom">
        <div
          className="lightbox-controls"
          role="toolbar"
          aria-label={t('Preview controls', 'Управление просмотром')}
        >
          {items.length > 1 && (
            <button
              type="button"
              className="lightbox-ctrl lightbox-mobile-nav"
              aria-label={t('Previous media', 'Предыдущий файл')}
              onClick={() => step(-1)}
            >
              <ChevronLeft size={18} />
            </button>
          )}
          <button
            type="button"
            className="lightbox-ctrl"
            aria-label={t('Zoom out', 'Уменьшить')}
            title={t('Zoom out (-)', 'Уменьшить (-)')}
            disabled={transform.scale <= MIN_LIGHTBOX_SCALE}
            onClick={() => zoomBy('out')}
          >
            <ZoomOut size={18} />
          </button>
          <button
            type="button"
            className="lightbox-zoom-readout tabular-nums"
            aria-label={t('Reset zoom', 'Сбросить масштаб')}
            title={t('Fit to screen (0)', 'По размеру экрана (0)')}
            onClick={resetTransform}
          >
            {zoomPercent}%
          </button>
          <button
            type="button"
            className="lightbox-ctrl"
            aria-label={t('Zoom in', 'Увеличить')}
            title={t('Zoom in (+)', 'Увеличить (+)')}
            disabled={transform.scale >= MAX_LIGHTBOX_SCALE}
            onClick={() => zoomBy('in')}
          >
            <ZoomIn size={18} />
          </button>
          {(isZoomed || transform.scale < 0.99) && (
            <button
              type="button"
              className="lightbox-ctrl"
              aria-label={t('Reset view', 'Сбросить вид')}
              title={t('Reset view (0)', 'Сбросить вид (0)')}
              onClick={resetTransform}
            >
              <RotateCcw size={16} />
            </button>
          )}
          {isGifItem && (
            <button
              type="button"
              className="lightbox-ctrl"
              aria-label={
                gifPaused
                  ? t('Play GIF', 'Воспроизвести GIF')
                  : t('Pause GIF', 'Пауза GIF')
              }
              title={
                gifPaused
                  ? t('Play GIF (Space)', 'Воспроизвести GIF (Пробел)')
                  : t('Pause GIF (Space)', 'Пауза GIF (Пробел)')
              }
              onClick={() => setGifPaused((paused) => !paused)}
            >
              {gifPaused ? <Play size={16} /> : <Pause size={16} />}
            </button>
          )}
          {items.length > 1 && (
            <button
              type="button"
              className="lightbox-ctrl lightbox-mobile-nav"
              aria-label={t('Next media', 'Следующий файл')}
              onClick={() => step(1)}
            >
              <ChevronRight size={18} />
            </button>
          )}
        </div>
      </footer>
    </div>,
    document.body,
  )
}
