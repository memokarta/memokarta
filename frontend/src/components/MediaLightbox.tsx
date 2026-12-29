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
  BookmarkPlus,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  Eraser,
  Eye,
  EyeOff,
  Hand,
  MapPin,
  Pause,
  Pencil,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Type,
  Undo2,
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
import {
  ANNOTATION_COLORS,
  DEFAULT_ANNOTATION_COLOR,
  DEFAULT_STROKE_WIDTH,
  DEFAULT_TEXT_SIZE,
  STROKE_WIDTHS,
  TEXT_SIZES,
  annotationCounts,
  formatTimecode,
  parseTimecode,
  sortTimecodes,
  type TimecodeAnnotation,
} from '@/lib/annotations'
import { useMediaAnnotations } from '@/lib/useMediaAnnotations'
import { title } from '@/features/board/model'
import { AssetImage } from './AssetImage'
import {
  MediaAnnotationOverlay,
  type AnnotationTool,
} from './MediaAnnotationOverlay'
import {
  MediaAnnotationPanel,
} from './MediaAnnotationPanel'
import { LightboxVideoPlayer } from './LightboxVideoPlayer'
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
  boardId?: string
  editable?: boolean
  share?: string
  onChange: (id: string) => void
  onClose: () => void
  onInspect?: (id: string) => void
}

const DOUBLE_TAP_MS = 280
const SWIPE_THRESHOLD = 64
const VIDEO_CONTROLS_GUARD_PX = 56

function isEditableTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false

  return Boolean(
    target.closest('input, textarea, select, [contenteditable="true"]'),
  )
}

export function MediaLightbox({
  items,
  activeId,
  boardId,
  editable = false,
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
  const canEdit = Boolean(editable && boardId && !share && item)

  const [transform, setTransform] = useState<LightboxTransform>(DEFAULT_TRANSFORM)
  const [dragging, setDragging] = useState(false)
  const [gifPaused, setGifPaused] = useState(false)
  const [videoFailed, setVideoFailed] = useState(false)
  const [tool, setTool] = useState<AnnotationTool>('view')
  const [color, setColor] = useState(DEFAULT_ANNOTATION_COLOR)
  const [strokeWidth, setStrokeWidth] = useState<number>(DEFAULT_STROKE_WIDTH)
  const [fontSize, setFontSize] = useState<number>(DEFAULT_TEXT_SIZE)
  const [showOverlay, setShowOverlay] = useState(true)
  const [selectedAnnotationId, setSelectedAnnotationId] = useState<string>()
  const [panelOpen, setPanelOpen] = useState(false)
  const [addingTimecode, setAddingTimecode] = useState(false)
  const [tcTimeInput, setTcTimeInput] = useState('0:00')
  const [tcEndInput, setTcEndInput] = useState('')
  const [tcTextInput, setTcTextInput] = useState('')
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)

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

  const annotations = useMediaAnnotations(item, boardId, canEdit)
  const counts = useMemo(
    () => annotationCounts(annotations.doc),
    [annotations.doc],
  )
  const timecodes = useMemo(
    () => sortTimecodes(annotations.doc.items),
    [annotations.doc.items],
  )

  useEffect(() => {
    transformRef.current = transform
  }, [transform])

  const hasPrev = items.length > 1
  const hasNext = items.length > 1
  const isVideo = item ? mediaKind(item) === 'video' : false
  const isGifItem = item ? isGif(item) : false

  const step = useCallback(
    (delta: -1 | 1) => {
      if (items.length <= 1) return

      const nextIndex = (index + delta + items.length) % items.length

      setTransform(DEFAULT_TRANSFORM)
      setGifPaused(false)
      setVideoFailed(false)
      setTool('view')
      setSelectedAnnotationId(undefined)
      setAddingTimecode(false)
      setCurrentTime(0)
      setDuration(0)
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

  const seekVideo = useCallback((seconds: number) => {
    const video = videoRef.current

    if (!video) return

    video.currentTime = Math.max(0, seconds)
    setCurrentTime(video.currentTime)
    void video.play().catch(() => {})
  }, [])

  const openAddTimecode = useCallback(() => {
    if (!canEdit || !isVideo) return

    const video = videoRef.current
    const captured = video ? video.currentTime : currentTime

    if (video) {
      setCurrentTime(captured)
      video.pause()
    }

    setTcTimeInput(formatTimecode(captured))
    setTcEndInput('')
    setTcTextInput('')
    setAddingTimecode(true)
  }, [canEdit, currentTime, isVideo])

  function submitInlineTimecode() {
    const seconds = parseTimecode(tcTimeInput)

    if (seconds === null) {
      warn(t('Enter a valid timecode like 1:24.', 'Введите таймкод, например 1:24.'))

      return
    }

    let endSeconds: number | undefined

    if (tcEndInput.trim()) {
      const parsedEnd = parseTimecode(tcEndInput)

      if (parsedEnd === null || parsedEnd <= seconds) {
        warn(
          t(
            'End time must be after start time.',
            'Время окончания должно быть больше начала.',
          ),
        )

        return
      }

      endSeconds = parsedEnd
    }

    const next: TimecodeAnnotation = {
      id: crypto.randomUUID(),
      type: 'timecode',
      time: seconds,
      ...(endSeconds !== undefined ? { endTime: endSeconds } : {}),
      text: tcTextInput.trim(),
      color,
    }

    annotations.add(next)
    setAddingTimecode(false)
    setTcEndInput('')
    setTcTextInput('')
  }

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

  // Keyboard shortcuts while open.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const typing = isEditableTarget(event.target)

      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
        if (!typing && canEdit && !event.shiftKey) {
          event.preventDefault()
          annotations.undo()
        }

        return
      }

      if (event.metaKey || event.ctrlKey || event.altKey) return

      if (event.key === 'Escape') {
        if (typing) {
          if (addingTimecode) {
            event.preventDefault()
            event.stopPropagation()
            setAddingTimecode(false)
          }

          return
        }

        event.preventDefault()
        event.stopPropagation()

        if (addingTimecode) {
          setAddingTimecode(false)
        } else if (selectedAnnotationId) {
          setSelectedAnnotationId(undefined)
        } else if (tool !== 'view') {
          setTool('view')
        } else {
          onClose()
        }

        return
      }

      if (typing) return

      const lower = event.key.toLowerCase()

      if (event.key === 'ArrowLeft') {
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
      } else if (canEdit && !isVideo && lower === 'v') {
        event.preventDefault()
        setTool('view')
      } else if (canEdit && !isVideo && lower === 'd') {
        event.preventDefault()
        setShowOverlay(true)
        setTool('draw')
      } else if (canEdit && !isVideo && lower === 't') {
        event.preventDefault()
        setShowOverlay(true)
        setTool('text')
      } else if (canEdit && !isVideo && lower === 'a') {
        event.preventDefault()
        setShowOverlay(true)
        setTool('pin')
      } else if (canEdit && !isVideo && lower === 'e') {
        event.preventDefault()
        setShowOverlay(true)
        setTool('erase')
      } else if (canEdit && isVideo && lower === 't') {
        event.preventDefault()
        openAddTimecode()
      } else if (event.key === ' ') {
        if (isVideo && videoRef.current) {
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
  }, [
    addingTimecode,
    annotations,
    canEdit,
    isGifItem,
    isVideo,
    onClose,
    openAddTimecode,
    resetTransform,
    selectedAnnotationId,
    step,
    tool,
    zoomBy,
  ])

  if (!item) return null

  const label = title(item, t)
  const src = fileUrl(item.assetId, share)
  const drawingActive = !isVideo && canEdit && tool !== 'view'
  const panelCount = isVideo
    ? counts.timecodes
    : counts.pins + counts.texts + counts.strokes

  function isVideoControlsArea(event: ReactPointerEvent<HTMLDivElement>) {
    if (!isVideo || !videoRef.current) return false

    const target = event.target as HTMLElement

    if (target !== videoRef.current && !videoRef.current.contains(target)) {
      return false
    }

    const rect = videoRef.current.getBoundingClientRect()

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

    if (
      target.closest(
        'button, a, input, .video-player-bar, .annotation-popover, .annotation-text-editor',
      )
    ) {
      return
    }

    pointers.current.set(event.pointerId, {
      x: event.clientX,
      y: event.clientY,
    })

    if (pointers.current.size === 1) {
      if (drawingActive && target.closest('.lightbox-media-frame')) return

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
      const ratio =
        pinchState.current.distance > 0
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
        const clickedOuter =
          target === stageRef.current ||
          target.classList.contains('lightbox-content')

        if (clickedOuter) {
          onClose()

          return
        }

        if (selectedAnnotationId && !target.closest('.annotation-popover, .annotation-text-editor')) {
          setSelectedAnnotationId(undefined)
        }

        if (event.pointerType === 'touch' && !isVideo && !drawingActive) {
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
      data-tool={drawingActive ? tool : undefined}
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
          {(canEdit || panelCount > 0) && (
            <button
              type="button"
              className="lightbox-btn lightbox-btn-pill"
              data-active={panelOpen || undefined}
              aria-label={
                isVideo
                  ? t('Timecodes', 'Таймкоды')
                  : t('Annotations', 'Аннотации')
              }
              title={
                isVideo
                  ? t('Timecodes', 'Таймкоды')
                  : t('Annotations', 'Аннотации')
              }
              onClick={() => setPanelOpen((open) => !open)}
            >
              {isVideo ? <Clock size={16} /> : <MapPin size={16} />}
              {panelCount > 0 && (
                <span className="lightbox-badge tabular-nums">{panelCount}</span>
              )}
            </button>
          )}
          {!isVideo && (counts.strokes > 0 || counts.pins > 0 || counts.texts > 0) && (
            <button
              type="button"
              className="lightbox-btn"
              aria-label={
                showOverlay
                  ? t('Hide annotations', 'Скрыть аннотации')
                  : t('Show annotations', 'Показать аннотации')
              }
              title={
                showOverlay
                  ? t('Hide annotations', 'Скрыть аннотации')
                  : t('Show annotations', 'Показать аннотации')
              }
              onClick={() => setShowOverlay((shown) => !shown)}
            >
              {showOverlay ? <Eye size={18} /> : <EyeOff size={18} />}
            </button>
          )}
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

      <div className="lightbox-workspace">
        <div
          ref={stageRef}
          className="lightbox-stage"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onDoubleClick={(event) => {
            if (isVideo || drawingActive) return
            const target = event.target as HTMLElement

            if (target.closest('button, a, .annotation-popover')) return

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
                <LightboxVideoPlayer
                  key={item.id}
                  videoRef={videoRef}
                  src={src}
                  label={label}
                  editable={canEdit}
                  timecodes={timecodes}
                  currentTime={currentTime}
                  duration={duration}
                  onTimeChange={setCurrentTime}
                  onDurationChange={setDuration}
                  onSeek={seekVideo}
                  onUpdateTimecode={annotations.update}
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
              <div className="lightbox-media-frame">
                <AssetImage
                  key={item.id}
                  className="lightbox-media"
                  src={src}
                  alt={label}
                  draggable={false}
                  paused={isGifItem && gifPaused}
                />
                <MediaAnnotationOverlay
                  annotations={annotations.doc.items}
                  mode={canEdit ? tool : 'view'}
                  editable={canEdit}
                  visible={showOverlay}
                  color={color}
                  strokeWidth={strokeWidth}
                  fontSize={fontSize}
                  selectedId={selectedAnnotationId}
                  onSelect={setSelectedAnnotationId}
                  onAdd={annotations.add}
                  onUpdate={annotations.update}
                  onRemove={annotations.remove}
                />
              </div>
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

        {panelOpen && (
          <MediaAnnotationPanel
            kind={isVideo ? 'video' : 'image'}
            annotations={annotations.doc.items}
            editable={canEdit}
            currentTime={currentTime}
            selectedId={selectedAnnotationId}
            onSelect={(id) => {
              setShowOverlay(true)
              setSelectedAnnotationId(id)
            }}
            onSeek={isVideo ? seekVideo : undefined}
            onAdd={annotations.add}
            onUpdate={annotations.update}
            onRemove={annotations.remove}
            onClearStrokes={
              canEdit ? () => annotations.clearTypes(['stroke']) : undefined
            }
            onClose={() => setPanelOpen(false)}
          />
        )}
      </div>

      <footer className="lightbox-bottom">
        {canEdit && isVideo && addingTimecode && (
          <form
            className="timecode-inline-popover"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => event.stopPropagation()}
            onSubmit={(event) => {
              event.preventDefault()
              submitInlineTimecode()
            }}
          >
            <div className="timecode-range-inputs">
              <input
                className="timecode-time-input tabular-nums"
                aria-label={t('Start time', 'Начало')}
                value={tcTimeInput}
                onChange={(event) => setTcTimeInput(event.target.value)}
              />
              <span className="timecode-dash" aria-hidden>-</span>
              <input
                className="timecode-time-input tabular-nums"
                aria-label={t('End time (optional)', 'Конец (необязательно)')}
                placeholder={t('End', 'Конец')}
                value={tcEndInput}
                onChange={(event) => setTcEndInput(event.target.value)}
              />
            </div>
            <input
              autoFocus
              className="timecode-text-input"
              aria-label={t('Timecode note', 'Описание таймкода')}
              placeholder={t('Add timecode note...', 'Описание таймкода...')}
              value={tcTextInput}
              onChange={(event) => setTcTextInput(event.target.value)}
            />
            <div className="annotation-swatch-row">
              {ANNOTATION_COLORS.map((swatch) => (
                <button
                  key={swatch.id}
                  type="button"
                  className="annotation-swatch"
                  data-active={color === swatch.hex || undefined}
                  style={{ backgroundColor: swatch.hex }}
                  aria-label={t(swatch.en, swatch.ru)}
                  onClick={() => setColor(swatch.hex)}
                />
              ))}
            </div>
            <button type="submit" className="timecode-btn-primary">
              {t('Add', 'Добавить')}
            </button>
            <button
              type="button"
              className="annotation-icon-btn"
              aria-label={t('Cancel', 'Отмена')}
              onClick={() => setAddingTimecode(false)}
            >
              <X size={15} />
            </button>
          </form>
        )}
        {canEdit &&
          !isVideo &&
          (tool === 'draw' || tool === 'text' || tool === 'pin') && (
          <div
            className="lightbox-style-bar"
            role="toolbar"
            aria-label={t('Annotation style', 'Стиль аннотации')}
          >
            <div className="annotation-swatch-row">
              {ANNOTATION_COLORS.map((swatch) => (
                <button
                  key={swatch.id}
                  type="button"
                  className="annotation-swatch"
                  data-active={color === swatch.hex || undefined}
                  style={{ backgroundColor: swatch.hex }}
                  aria-label={t(swatch.en, swatch.ru)}
                  onClick={() => setColor(swatch.hex)}
                />
              ))}
            </div>
            {tool === 'draw' && (
              <>
                <span className="lightbox-sep" aria-hidden />
                <div className="annotation-width-row">
                  {STROKE_WIDTHS.map((size) => (
                    <button
                      key={size}
                      type="button"
                      className="annotation-width-btn"
                      data-active={strokeWidth === size || undefined}
                      aria-label={t(`Stroke size ${size}`, `Толщина ${size}`)}
                      onClick={() => setStrokeWidth(size)}
                    >
                      <span
                        style={{
                          width: Math.max(4, Math.min(12, size)),
                          height: Math.max(4, Math.min(12, size)),
                        }}
                      />
                    </button>
                  ))}
                </div>
              </>
            )}
            {tool === 'text' && (
              <>
                <span className="lightbox-sep" aria-hidden />
                <div className="annotation-size-row">
                  {TEXT_SIZES.map((size, i) => {
                    const labels = ['S', 'M', 'L'] as const

                    return (
                      <button
                        key={size}
                        type="button"
                        className="annotation-size-btn"
                        data-active={fontSize === size || undefined}
                        aria-label={t(
                          `Text size ${labels[i]}`,
                          `Размер текста ${labels[i]}`,
                        )}
                        onClick={() => setFontSize(size)}
                      >
                        {labels[i]}
                      </button>
                    )
                  })}
                </div>
              </>
            )}
          </div>
        )}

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

          {canEdit && !isVideo && (
            <>
              <span className="lightbox-sep" aria-hidden />
              <button
                type="button"
                className="lightbox-ctrl"
                data-active={tool === 'view' || undefined}
                aria-label={t('Pan and zoom', 'Просмотр и масштаб')}
                title={t('Pan (V)', 'Просмотр (V)')}
                onClick={() => setTool('view')}
              >
                <Hand size={16} />
              </button>
              <button
                type="button"
                className="lightbox-ctrl"
                data-active={tool === 'draw' || undefined}
                aria-label={t('Draw', 'Рисовать')}
                title={t('Draw (D)', 'Рисовать (D)')}
                onClick={() => {
                  setShowOverlay(true)
                  setTool('draw')
                }}
              >
                <Pencil size={16} />
              </button>
              <button
                type="button"
                className="lightbox-ctrl"
                data-active={tool === 'text' || undefined}
                aria-label={t('Add text', 'Добавить текст')}
                title={t('Text (T)', 'Текст (T)')}
                onClick={() => {
                  setShowOverlay(true)
                  setTool('text')
                }}
              >
                <Type size={16} />
              </button>
              <button
                type="button"
                className="lightbox-ctrl"
                data-active={tool === 'pin' || undefined}
                aria-label={t('Add annotation pin', 'Добавить метку')}
                title={t('Add annotation (A)', 'Добавить метку (A)')}
                onClick={() => {
                  setShowOverlay(true)
                  setTool('pin')
                }}
              >
                <MapPin size={16} />
              </button>
              <button
                type="button"
                className="lightbox-ctrl"
                data-active={tool === 'erase' || undefined}
                aria-label={t('Erase annotation', 'Ластик')}
                title={t('Erase (E)', 'Ластик (E)')}
                onClick={() => {
                  setShowOverlay(true)
                  setTool('erase')
                }}
              >
                <Eraser size={16} />
              </button>
              <button
                type="button"
                className="lightbox-ctrl"
                disabled={!annotations.canUndo}
                aria-label={t('Undo', 'Отменить')}
                title={t('Undo (Ctrl+Z)', 'Отменить (Ctrl+Z)')}
                onClick={annotations.undo}
              >
                <Undo2 size={16} />
              </button>
            </>
          )}

          {canEdit && isVideo && (
            <>
              <span className="lightbox-sep" aria-hidden />
              <button
                type="button"
                className="lightbox-ctrl-pill"
                aria-label={t('Add timecode', 'Добавить таймкод')}
                title={t('Add timecode (T)', 'Добавить таймкод (T)')}
                onClick={openAddTimecode}
              >
                <BookmarkPlus size={16} />
                <span className="tabular-nums">{formatTimecode(currentTime)}</span>
              </button>
            </>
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
