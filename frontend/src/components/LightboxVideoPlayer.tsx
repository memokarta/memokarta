import {
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react'
import {
  Maximize,
  Pause,
  Play,
  Volume2,
  VolumeX,
} from 'lucide-react'
import { useText } from '@/lib/locale'
import {
  DEFAULT_ANNOTATION_COLOR,
  findActiveTimecode,
  formatTimeRange,
  formatTimecode,
  type TimecodeAnnotation,
} from '@/lib/annotations'

type Props = {
  videoRef: RefObject<HTMLVideoElement | null>
  src: string
  label: string
  editable?: boolean
  timecodes: readonly TimecodeAnnotation[]
  currentTime: number
  duration: number
  onTimeChange: (time: number) => void
  onDurationChange: (duration: number) => void
  onSeek: (time: number) => void
  onUpdateTimecode?: (
    id: string,
    patch: { time?: number; endTime?: number },
  ) => void
  onError: () => void
}

type DragKind = 'point' | 'range-start' | 'range-end' | 'range-move'

type MarkerDrag = {
  id: string
  kind: DragKind
  pointerId: number
  startX: number
  moved: boolean
  origTime: number
  origEndTime?: number
}

const MIN_RANGE_GAP = 0.25

function round2(value: number) {
  return Math.round(value * 100) / 100
}

export function LightboxVideoPlayer({
  videoRef,
  src,
  label,
  editable = false,
  timecodes,
  currentTime,
  duration,
  onTimeChange,
  onDurationChange,
  onSeek,
  onUpdateTimecode,
  onError,
}: Props) {
  const t = useText()
  const wrapRef = useRef<HTMLDivElement>(null)
  const trackRef = useRef<HTMLDivElement>(null)
  const [playing, setPlaying] = useState(true)
  const [muted, setMuted] = useState(false)
  const [volume, setVolume] = useState(1)
  const [scrubbing, setScrubbing] = useState(false)
  const markerDragRef = useRef<MarkerDrag | null>(null)
  const [dragPreview, setDragPreview] = useState<{
    id: string
    time: number
    endTime?: number
  } | null>(null)

  const activeId = findActiveTimecode(timecodes, currentTime)
  const progress =
    duration > 0 ? Math.max(0, Math.min(100, (currentTime / duration) * 100)) : 0

  function togglePlay() {
    const video = videoRef.current

    if (!video) return

    if (video.paused) void video.play().catch(() => {})
    else video.pause()
  }

  function toggleMute() {
    const video = videoRef.current

    if (!video) return

    video.muted = !video.muted
    setMuted(video.muted)
  }

  function changeVolume(next: number) {
    const video = videoRef.current

    if (!video) return

    video.volume = next
    video.muted = next === 0
    setVolume(next)
    setMuted(video.muted)
  }

  function toggleFullscreen() {
    const target = wrapRef.current ?? videoRef.current

    if (!target) return

    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {})
    } else if (target.requestFullscreen) {
      void target.requestFullscreen().catch(() => {})
    }
  }

  function timeFromClientX(clientX: number) {
    const track = trackRef.current

    if (!track || duration <= 0) return 0

    const rect = track.getBoundingClientRect()
    const fraction = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width))

    return round2(fraction * duration)
  }

  function seekFromClientX(clientX: number) {
    const video = videoRef.current

    if (!video || duration <= 0) return

    const nextTime = timeFromClientX(clientX)

    video.currentTime = nextTime
    onTimeChange(nextTime)
  }

  function onTrackPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0 && event.pointerType === 'mouse') return

    const target = event.target as HTMLElement

    if (target.closest('.timecode-marker, .timecode-range')) return

    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    setScrubbing(true)
    seekFromClientX(event.clientX)
  }

  function onTrackPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    if (!scrubbing) return

    event.stopPropagation()
    seekFromClientX(event.clientX)
  }

  function onTrackPointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    if (!scrubbing) return

    event.stopPropagation()
    setScrubbing(false)
  }

  function startMarkerDrag(
    event: ReactPointerEvent<HTMLElement>,
    entry: TimecodeAnnotation,
    kind: DragKind,
  ) {
    event.stopPropagation()

    if (!editable || !onUpdateTimecode || duration <= 0) {
      onSeek(entry.time)

      return
    }

    if (event.button !== 0 && event.pointerType === 'mouse') return

    event.currentTarget.setPointerCapture(event.pointerId)
    markerDragRef.current = {
      id: entry.id,
      kind,
      pointerId: event.pointerId,
      startX: event.clientX,
      moved: false,
      origTime: entry.time,
      origEndTime: entry.endTime,
    }
  }

  function moveMarkerDrag(event: ReactPointerEvent<HTMLElement>) {
    const drag = markerDragRef.current

    if (!drag || drag.pointerId !== event.pointerId || duration <= 0) return

    event.stopPropagation()

    if (!drag.moved && Math.abs(event.clientX - drag.startX) > 3) {
      drag.moved = true
    }

    if (!drag.moved) return

    const track = trackRef.current

    if (!track) return

    const rect = track.getBoundingClientRect()
    const pointerTime = timeFromClientX(event.clientX)
    let nextTime = drag.origTime
    let nextEnd = drag.origEndTime

    if (drag.kind === 'point') {
      nextTime = pointerTime
    } else if (drag.kind === 'range-start' && drag.origEndTime !== undefined) {
      nextTime = Math.min(pointerTime, round2(drag.origEndTime - MIN_RANGE_GAP))
      nextTime = Math.max(0, nextTime)
    } else if (drag.kind === 'range-end' && drag.origEndTime !== undefined) {
      nextEnd = Math.max(pointerTime, round2(drag.origTime + MIN_RANGE_GAP))
      nextEnd = Math.min(duration, nextEnd)
    } else if (drag.kind === 'range-move' && drag.origEndTime !== undefined) {
      const span = drag.origEndTime - drag.origTime
      const deltaSec = ((event.clientX - drag.startX) / rect.width) * duration
      const clampedStart = Math.max(
        0,
        Math.min(duration - span, drag.origTime + deltaSec),
      )

      nextTime = round2(clampedStart)
      nextEnd = round2(clampedStart + span)
    }

    setDragPreview({ id: drag.id, time: nextTime, endTime: nextEnd })

    const video = videoRef.current

    if (video) {
      const previewSec = drag.kind === 'range-end' && nextEnd !== undefined ? nextEnd : nextTime
      video.currentTime = previewSec
      onTimeChange(previewSec)
    }
  }

  function finishMarkerDrag(
    event: ReactPointerEvent<HTMLElement>,
    entry: TimecodeAnnotation,
  ) {
    const drag = markerDragRef.current

    if (!drag || drag.pointerId !== event.pointerId) return

    event.stopPropagation()
    markerDragRef.current = null

    if (drag.moved && dragPreview && dragPreview.id === entry.id) {
      onUpdateTimecode?.(entry.id, {
        time: dragPreview.time,
        ...(dragPreview.endTime !== undefined
          ? { endTime: dragPreview.endTime }
          : {}),
      })
      setDragPreview(null)
    } else {
      setDragPreview(null)
      onSeek(entry.time)
    }
  }

  return (
    <div ref={wrapRef} className="lightbox-video-wrap">
      <video
        ref={videoRef}
        className="lightbox-media"
        src={src}
        autoPlay
        playsInline
        preload="auto"
        aria-label={label}
        onClick={(event) => {
          event.stopPropagation()
          togglePlay()
        }}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onVolumeChange={(event) => {
          setMuted(event.currentTarget.muted)
          setVolume(event.currentTarget.volume)
        }}
        onLoadedMetadata={(event) => {
          const el = event.currentTarget
          if (Number.isFinite(el.duration)) onDurationChange(el.duration)
        }}
        onDurationChange={(event) => {
          const el = event.currentTarget
          if (Number.isFinite(el.duration)) onDurationChange(el.duration)
        }}
        onTimeUpdate={(event) => {
          if (!scrubbing && !markerDragRef.current) {
            onTimeChange(event.currentTarget.currentTime)
          }
        }}
        onError={onError}
      />

      <div
        className="video-player-bar"
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
      >
        <button
          type="button"
          className="video-bar-btn"
          aria-label={playing ? t('Pause', 'Пауза') : t('Play', 'Воспроизвести')}
          onClick={togglePlay}
        >
          {playing ? <Pause size={16} /> : <Play size={16} />}
        </button>

        <div
          ref={trackRef}
          className="video-scrubber"
          role="slider"
          aria-label={t('Seek video', 'Перемотка видео')}
          aria-valuemin={0}
          aria-valuemax={Math.round(duration)}
          aria-valuenow={Math.round(currentTime)}
          tabIndex={0}
          onPointerDown={onTrackPointerDown}
          onPointerMove={onTrackPointerMove}
          onPointerUp={onTrackPointerUp}
          onPointerCancel={onTrackPointerUp}
        >
          <div className="video-scrubber-rail">
            <div
              className="video-scrubber-fill"
              style={{ width: `${progress}%` }}
            />
            {duration > 0 &&
              timecodes.map((entry) => {
                const effectiveTime =
                  dragPreview?.id === entry.id ? dragPreview.time : entry.time
                const effectiveEnd =
                  dragPreview?.id === entry.id
                    ? dragPreview.endTime
                    : entry.endTime
                const markerColor = entry.color || DEFAULT_ANNOTATION_COLOR
                const isRange =
                  effectiveEnd !== undefined && effectiveEnd > effectiveTime
                const tip = `${formatTimeRange(effectiveTime, effectiveEnd)}${entry.text ? ` - ${entry.text}` : ''}`

                if (isRange) {
                  const left = Math.max(
                    0,
                    Math.min(100, (effectiveTime / duration) * 100),
                  )
                  const right = Math.max(
                    left,
                    Math.min(100, (effectiveEnd / duration) * 100),
                  )

                  return (
                    <div
                      key={entry.id}
                      className="timecode-range"
                      data-active={activeId === entry.id || undefined}
                      data-dragging={dragPreview?.id === entry.id || undefined}
                      style={{
                        left: `${left}%`,
                        width: `${Math.max(1, right - left)}%`,
                        backgroundColor: markerColor,
                      }}
                      title={tip}
                      onPointerDown={(event) =>
                        startMarkerDrag(event, entry, 'range-move')
                      }
                      onPointerMove={moveMarkerDrag}
                      onPointerUp={(event) => finishMarkerDrag(event, entry)}
                      onPointerCancel={(event) => finishMarkerDrag(event, entry)}
                    >
                      {editable && (
                        <>
                          <span
                            className="timecode-range-handle timecode-range-start"
                            style={{ backgroundColor: markerColor }}
                            onPointerDown={(event) =>
                              startMarkerDrag(event, entry, 'range-start')
                            }
                            onPointerMove={moveMarkerDrag}
                            onPointerUp={(event) =>
                              finishMarkerDrag(event, entry)
                            }
                            onPointerCancel={(event) =>
                              finishMarkerDrag(event, entry)
                            }
                          />
                          <span
                            className="timecode-range-handle timecode-range-end"
                            style={{ backgroundColor: markerColor }}
                            onPointerDown={(event) =>
                              startMarkerDrag(event, entry, 'range-end')
                            }
                            onPointerMove={moveMarkerDrag}
                            onPointerUp={(event) =>
                              finishMarkerDrag(event, entry)
                            }
                            onPointerCancel={(event) =>
                              finishMarkerDrag(event, entry)
                            }
                          />
                        </>
                      )}
                      {dragPreview?.id === entry.id && (
                        <span className="timecode-drag-tip tabular-nums">
                          {formatTimeRange(effectiveTime, effectiveEnd)}
                        </span>
                      )}
                    </div>
                  )
                }

                const left = Math.max(
                  0,
                  Math.min(100, (effectiveTime / duration) * 100),
                )

                return (
                  <button
                    key={entry.id}
                    type="button"
                    className="timecode-marker"
                    data-active={activeId === entry.id || undefined}
                    data-dragging={dragPreview?.id === entry.id || undefined}
                    style={{
                      left: `${left}%`,
                      backgroundColor: markerColor,
                    }}
                    title={tip}
                    aria-label={tip}
                    onPointerDown={(event) =>
                      startMarkerDrag(event, entry, 'point')
                    }
                    onPointerMove={moveMarkerDrag}
                    onPointerUp={(event) => finishMarkerDrag(event, entry)}
                    onPointerCancel={(event) => finishMarkerDrag(event, entry)}
                    onClick={(event) => event.stopPropagation()}
                  >
                    {dragPreview?.id === entry.id && (
                      <span className="timecode-drag-tip tabular-nums">
                        {formatTimecode(effectiveTime)}
                      </span>
                    )}
                  </button>
                )
              })}
            <div
              className="video-scrubber-thumb"
              style={{ left: `${progress}%` }}
            />
          </div>
        </div>

        <span className="video-time-readout tabular-nums">
          {formatTimecode(currentTime)} / {formatTimecode(duration)}
        </span>

        <button
          type="button"
          className="video-bar-btn"
          aria-label={muted ? t('Unmute', 'Включить звук') : t('Mute', 'Выключить звук')}
          onClick={toggleMute}
        >
          {muted || volume === 0 ? <VolumeX size={16} /> : <Volume2 size={16} />}
        </button>

        <input
          type="range"
          className="video-volume-slider"
          aria-label={t('Volume', 'Громкость')}
          min={0}
          max={1}
          step={0.05}
          value={muted ? 0 : volume}
          onChange={(event) => changeVolume(event.currentTarget.valueAsNumber)}
        />

        <button
          type="button"
          className="video-bar-btn"
          aria-label={t('Fullscreen', 'На весь экран')}
          onClick={toggleFullscreen}
        >
          <Maximize size={15} />
        </button>
      </div>
    </div>
  )
}
