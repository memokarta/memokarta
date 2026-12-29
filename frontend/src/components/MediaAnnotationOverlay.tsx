import {
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { Trash2, X } from 'lucide-react'
import { useText } from '@/lib/locale'
import {
  ANNOTATION_COLORS,
  ANNOTATION_VIEWBOX,
  DEFAULT_ANNOTATION_COLOR,
  DEFAULT_STROKE_WIDTH,
  DEFAULT_TEXT_SIZE,
  TEXT_SIZES,
  isPinAnnotation,
  isStrokeAnnotation,
  isTextAnnotation,
  simplifyPoints,
  strokePathD,
  type MediaAnnotation,
  type NormalizedPoint,
  type PinAnnotation,
  type StrokeAnnotation,
  type TextAnnotation,
} from '@/lib/annotations'

export type AnnotationTool = 'view' | 'draw' | 'text' | 'pin' | 'erase'

type Props = {
  annotations: readonly MediaAnnotation[]
  mode?: AnnotationTool
  editable?: boolean
  compact?: boolean
  visible?: boolean
  color?: string
  strokeWidth?: number
  fontSize?: number
  selectedId?: string
  onSelect?: (id: string | undefined) => void
  onAdd?: (annotation: MediaAnnotation) => void
  onUpdate?: (id: string, patch: Partial<MediaAnnotation>) => void
  onRemove?: (id: string) => void
}

function clamp01(value: number) {
  return Math.max(0, Math.min(1, value))
}

const SIZE_LABELS = ['S', 'M', 'L'] as const

export function MediaAnnotationOverlay({
  annotations,
  mode = 'view',
  editable = false,
  compact = false,
  visible = true,
  color = DEFAULT_ANNOTATION_COLOR,
  strokeWidth = DEFAULT_STROKE_WIDTH,
  fontSize = DEFAULT_TEXT_SIZE,
  selectedId,
  onSelect,
  onAdd,
  onUpdate,
  onRemove,
}: Props) {
  const t = useText()
  const overlayRef = useRef<HTMLDivElement>(null)
  const [livePoints, setLivePoints] = useState<NormalizedPoint[] | null>(null)
  const drawingPointer = useRef<number | null>(null)
  const draggingItem = useRef<{
    id: string
    pointerId: number
    moved: boolean
    startX: number
    startY: number
  } | null>(null)
  const [dragPreview, setDragPreview] = useState<{
    id: string
    x: number
    y: number
  } | null>(null)

  if (!visible) return null

  const strokes = annotations.filter(isStrokeAnnotation)
  const pins = annotations.filter(isPinAnnotation)
  const texts = annotations.filter(isTextAnnotation)

  if (compact && !strokes.length && !pins.length && !texts.length) return null

  const interactive = !compact && editable
  const activeOverlay = interactive && mode !== 'view'

  function toNormalized(clientX: number, clientY: number): NormalizedPoint {
    const rect = overlayRef.current!.getBoundingClientRect()

    if (!rect.width || !rect.height) return { x: 0.5, y: 0.5 }

    return {
      x: clamp01((clientX - rect.left) / rect.width),
      y: clamp01((clientY - rect.top) / rect.height),
    }
  }

  function handleOverlayPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (!interactive) return
    if (event.button !== 0 && event.pointerType === 'mouse') return

    const target = event.target as HTMLElement

    if (
      target.closest(
        '.annotation-pin, .annotation-popover, .annotation-text, .annotation-text-editor',
      )
    ) {
      return
    }

    if (mode === 'draw') {
      event.stopPropagation()
      event.preventDefault()
      event.currentTarget.setPointerCapture(event.pointerId)
      drawingPointer.current = event.pointerId
      onSelect?.(undefined)
      const pt = toNormalized(event.clientX, event.clientY)
      setLivePoints([pt])
    } else if (mode === 'pin') {
      event.stopPropagation()
      event.preventDefault()
      const pt = toNormalized(event.clientX, event.clientY)
      const next: PinAnnotation = {
        id: crypto.randomUUID(),
        type: 'pin',
        x: Math.round(pt.x * 10000) / 10000,
        y: Math.round(pt.y * 10000) / 10000,
        color,
        text: '',
      }

      onAdd?.(next)
      onSelect?.(next.id)
    } else if (mode === 'text') {
      event.stopPropagation()
      event.preventDefault()
      const pt = toNormalized(event.clientX, event.clientY)
      const next: TextAnnotation = {
        id: crypto.randomUUID(),
        type: 'text',
        x: Math.round(pt.x * 10000) / 10000,
        y: Math.round(pt.y * 10000) / 10000,
        color,
        fontSize,
        text: '',
      }

      onAdd?.(next)
      onSelect?.(next.id)
    } else if (mode === 'erase') {
      event.stopPropagation()
    }
  }

  function handleOverlayPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    if (
      mode === 'draw' &&
      drawingPointer.current === event.pointerId &&
      livePoints
    ) {
      event.stopPropagation()
      const pt = toNormalized(event.clientX, event.clientY)
      const last = livePoints[livePoints.length - 1]

      if (Math.hypot(pt.x - last.x, pt.y - last.y) < 0.002) return

      setLivePoints((prev) => (prev ? [...prev, pt] : [pt]))
    }
  }

  function finishStroke(event: ReactPointerEvent<HTMLDivElement>) {
    if (drawingPointer.current !== event.pointerId) return

    event.stopPropagation()
    drawingPointer.current = null

    if (livePoints && livePoints.length >= 2) {
      const simplified = simplifyPoints(livePoints)

      if (simplified.length >= 2) {
        const stroke: StrokeAnnotation = {
          id: crypto.randomUUID(),
          type: 'stroke',
          points: simplified,
          color,
          strokeWidth,
        }

        onAdd?.(stroke)
      }
    }

    setLivePoints(null)
  }

  function handlePositionedPointerDown(
    event: ReactPointerEvent<HTMLElement>,
    id: string,
  ) {
    event.stopPropagation()

    if (interactive && mode === 'erase') {
      event.preventDefault()
      onRemove?.(id)
      if (selectedId === id) onSelect?.(undefined)

      return
    }

    if (!interactive) {
      onSelect?.(selectedId === id ? undefined : id)

      return
    }

    if (event.button !== 0 && event.pointerType === 'mouse') return

    event.currentTarget.setPointerCapture(event.pointerId)
    draggingItem.current = {
      id,
      pointerId: event.pointerId,
      moved: false,
      startX: event.clientX,
      startY: event.clientY,
    }
  }

  function handlePositionedPointerMove(event: ReactPointerEvent<HTMLElement>) {
    const drag = draggingItem.current

    if (!drag || drag.pointerId !== event.pointerId) return

    event.stopPropagation()

    if (
      !drag.moved &&
      Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) > 4
    ) {
      drag.moved = true
    }

    if (drag.moved) {
      const pt = toNormalized(event.clientX, event.clientY)
      setDragPreview({ id: drag.id, x: pt.x, y: pt.y })
    }
  }

  function handlePositionedPointerUp(
    event: ReactPointerEvent<HTMLElement>,
    id: string,
  ) {
    const drag = draggingItem.current

    if (!drag || drag.pointerId !== event.pointerId) return

    event.stopPropagation()
    draggingItem.current = null

    if (drag.moved && dragPreview && dragPreview.id === id) {
      onUpdate?.(id, {
        x: Math.round(dragPreview.x * 10000) / 10000,
        y: Math.round(dragPreview.y * 10000) / 10000,
      })
      setDragPreview(null)
    } else {
      setDragPreview(null)
      onSelect?.(selectedId === id ? undefined : id)
    }
  }

  const selectedPin = !compact
    ? pins.find((pin) => pin.id === selectedId)
    : undefined

  return (
    <div
      ref={overlayRef}
      className="media-annotation-overlay"
      data-mode={activeOverlay ? mode : 'view'}
      data-compact={compact || undefined}
      onPointerDown={handleOverlayPointerDown}
      onPointerMove={handleOverlayPointerMove}
      onPointerUp={finishStroke}
      onPointerCancel={finishStroke}
    >
      <svg
        className="annotation-svg"
        viewBox={`0 0 ${ANNOTATION_VIEWBOX} ${ANNOTATION_VIEWBOX}`}
        preserveAspectRatio="none"
      >
        {strokes.map((stroke) => {
          const width = compact
            ? Math.max(1.5, (stroke.strokeWidth ?? DEFAULT_STROKE_WIDTH) * 0.45)
            : (stroke.strokeWidth ?? DEFAULT_STROKE_WIDTH)
          const d = strokePathD(stroke.points)

          return (
            <g key={stroke.id} className="annotation-stroke-group">
              <path
                d={d}
                fill="none"
                stroke={stroke.color || DEFAULT_ANNOTATION_COLOR}
                strokeWidth={width}
                strokeLinecap="round"
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
              {interactive && mode === 'erase' && (
                <path
                  d={d}
                  className="annotation-stroke-hit"
                  fill="none"
                  stroke="transparent"
                  strokeWidth={Math.max(18, width * 3)}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  vectorEffect="non-scaling-stroke"
                  onPointerDown={(event) => {
                    event.stopPropagation()
                    onRemove?.(stroke.id)
                  }}
                />
              )}
            </g>
          )
        })}
        {livePoints && livePoints.length >= 2 && (
          <path
            d={strokePathD(livePoints)}
            fill="none"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        )}
      </svg>

      {texts.map((entry) => {
        const pos =
          dragPreview && dragPreview.id === entry.id
            ? { x: dragPreview.x, y: dragPreview.y }
            : { x: entry.x, y: entry.y }
        const textColor = entry.color || DEFAULT_ANNOTATION_COLOR
        const textSize = entry.fontSize ?? DEFAULT_TEXT_SIZE

        if (compact) {
          if (!entry.text.trim()) return null

          return (
            <span
              key={entry.id}
              className="annotation-text-compact"
              style={{
                left: `${pos.x * 100}%`,
                top: `${pos.y * 100}%`,
                color: textColor,
              }}
              aria-hidden
            >
              {entry.text}
            </span>
          )
        }

        const isSelected = selectedId === entry.id

        if (isSelected && editable) {
          return (
            <div
              key={entry.id}
              className="annotation-text-editor"
              style={{
                left: `${pos.x * 100}%`,
                top: `${pos.y * 100}%`,
              }}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => event.stopPropagation()}
              onDoubleClick={(event) => event.stopPropagation()}
            >
              <div className="annotation-text-bar">
                <div className="annotation-swatch-row">
                  {ANNOTATION_COLORS.map((swatch) => (
                    <button
                      key={swatch.id}
                      type="button"
                      className="annotation-swatch"
                      data-active={textColor === swatch.hex || undefined}
                      style={{ backgroundColor: swatch.hex }}
                      aria-label={t(swatch.en, swatch.ru)}
                      onClick={() =>
                        onUpdate?.(entry.id, { color: swatch.hex })
                      }
                    />
                  ))}
                </div>
                <div className="annotation-size-row">
                  {TEXT_SIZES.map((sz, i) => (
                    <button
                      key={sz}
                      type="button"
                      className="annotation-size-btn"
                      data-active={textSize === sz || undefined}
                      aria-label={t(`Text size ${SIZE_LABELS[i]}`, `Размер текста ${SIZE_LABELS[i]}`)}
                      onClick={() => onUpdate?.(entry.id, { fontSize: sz })}
                    >
                      {SIZE_LABELS[i]}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  className="annotation-icon-btn annotation-icon-danger"
                  aria-label={t('Delete text', 'Удалить текст')}
                  onClick={() => {
                    onRemove?.(entry.id)
                    onSelect?.(undefined)
                  }}
                >
                  <Trash2 size={14} />
                </button>
                <button
                  type="button"
                  className="annotation-icon-btn"
                  aria-label={t('Done', 'Готово')}
                  onClick={() => {
                    if (!entry.text.trim()) onRemove?.(entry.id)
                    onSelect?.(undefined)
                  }}
                >
                  <X size={14} />
                </button>
              </div>
              <div
                className="annotation-text-sizer"
                data-value={(entry.text || t('Type text...', 'Введите текст...')) + ' '}
                style={{ fontSize: `${textSize}px` }}
              >
                <textarea
                  autoFocus
                  className="annotation-text-input"
                  rows={1}
                  placeholder={t('Type text...', 'Введите текст...')}
                  style={{ color: textColor, fontSize: `${textSize}px` }}
                  value={entry.text}
                  onChange={(event) =>
                    onUpdate?.(entry.id, { text: event.target.value })
                  }
                  onKeyDown={(event) => {
                    if (event.key === 'Escape') {
                      event.stopPropagation()
                      if (!entry.text.trim()) onRemove?.(entry.id)
                      onSelect?.(undefined)
                    }
                  }}
                />
              </div>
            </div>
          )
        }

        return (
          <button
            key={entry.id}
            type="button"
            className="annotation-text"
            style={{
              left: `${pos.x * 100}%`,
              top: `${pos.y * 100}%`,
              color: textColor,
              fontSize: `${textSize}px`,
            }}
            onPointerDown={(event) =>
              handlePositionedPointerDown(event, entry.id)
            }
            onPointerMove={handlePositionedPointerMove}
            onPointerUp={(event) => handlePositionedPointerUp(event, entry.id)}
            onClick={(event) => event.stopPropagation()}
          >
            {entry.text || t('Text', 'Текст')}
          </button>
        )
      })}

      {pins.map((pin, idx) => {
        const pos =
          dragPreview && dragPreview.id === pin.id
            ? { x: dragPreview.x, y: dragPreview.y }
            : { x: pin.x, y: pin.y }
        const pinColor = pin.color || DEFAULT_ANNOTATION_COLOR

        if (compact) {
          return (
            <span
              key={pin.id}
              className="annotation-pin-dot"
              style={{
                left: `${pos.x * 100}%`,
                top: `${pos.y * 100}%`,
                backgroundColor: pinColor,
              }}
              aria-hidden
            />
          )
        }

        return (
          <button
            key={pin.id}
            type="button"
            className="annotation-pin"
            data-selected={selectedId === pin.id || undefined}
            style={{
              left: `${pos.x * 100}%`,
              top: `${pos.y * 100}%`,
              backgroundColor: pinColor,
            }}
            aria-label={
              pin.text
                ? `${idx + 1}: ${pin.text}`
                : t(`Annotation ${idx + 1}`, `Аннотация ${idx + 1}`)
            }
            title={pin.text || t('Annotation', 'Аннотация')}
            onPointerDown={(event) =>
              handlePositionedPointerDown(event, pin.id)
            }
            onPointerMove={handlePositionedPointerMove}
            onPointerUp={(event) => handlePositionedPointerUp(event, pin.id)}
            onClick={(event) => event.stopPropagation()}
          >
            {idx + 1}
          </button>
        )
      })}

      {selectedPin && (
        <div
          className="annotation-popover"
          style={{
            left: `${Math.min(82, Math.max(18, selectedPin.x * 100))}%`,
            top: `${selectedPin.y > 0.65 ? selectedPin.y * 100 - 4 : selectedPin.y * 100 + 4}%`,
            transform:
              selectedPin.y > 0.65
                ? 'translate(-50%, -100%)'
                : 'translate(-50%, 0)',
          }}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
        >
          <div className="annotation-popover-head">
            <div className="annotation-swatch-row">
              {editable &&
                ANNOTATION_COLORS.map((swatch) => (
                  <button
                    key={swatch.id}
                    type="button"
                    className="annotation-swatch"
                    data-active={
                      (selectedPin.color || DEFAULT_ANNOTATION_COLOR) ===
                        swatch.hex || undefined
                    }
                    style={{ backgroundColor: swatch.hex }}
                    aria-label={t(swatch.en, swatch.ru)}
                    onClick={() =>
                      onUpdate?.(selectedPin.id, { color: swatch.hex })
                    }
                  />
                ))}
            </div>
            <div className="annotation-popover-actions">
              {editable && (
                <button
                  type="button"
                  className="annotation-icon-btn annotation-icon-danger"
                  aria-label={t('Delete annotation', 'Удалить аннотацию')}
                  onClick={() => {
                    onRemove?.(selectedPin.id)
                    onSelect?.(undefined)
                  }}
                >
                  <Trash2 size={14} />
                </button>
              )}
              <button
                type="button"
                className="annotation-icon-btn"
                aria-label={t('Close', 'Закрыть')}
                onClick={() => onSelect?.(undefined)}
              >
                <X size={14} />
              </button>
            </div>
          </div>
          {editable ? (
            <textarea
              autoFocus
              className="annotation-popover-input"
              rows={2}
              placeholder={t('Add annotation note...', 'Добавить заметку...')}
              value={selectedPin.text}
              onChange={(event) =>
                onUpdate?.(selectedPin.id, { text: event.target.value })
              }
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.stopPropagation()
                  onSelect?.(undefined)
                }
              }}
            />
          ) : (
            <p className="annotation-popover-text">
              {selectedPin.text || t('No note', 'Без текста')}
            </p>
          )}
        </div>
      )}
    </div>
  )
}
