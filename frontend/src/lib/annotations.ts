import type { Item } from '@/gen/mind/v1/board_pb'

export const ANNOTATIONS_PROPERTY_KEY = 'annotations'
// Backend caps each property value at 128_000 bytes; keep headroom for safety.
export const MAX_ANNOTATIONS_BYTES = 120_000
export const ANNOTATION_VIEWBOX = 1000

export type AnnotationTarget = 'image' | 'video' | 'audio'

export type NormalizedPoint = {
  x: number
  y: number
}

export type AnnotationBase = {
  id: string
  type: string
  color?: string
  createdAt?: number
  /** Optional media timestamp in seconds (used by timecodes and future frame-anchored annotations). */
  time?: number
  /** Optional end timestamp in seconds (for future range/segment annotations). */
  endTime?: number
  /** Optional human-readable label or note. */
  text?: string
  /** Optional extensible metadata bag for future annotation kinds. */
  meta?: Record<string, unknown>
}

export type StrokeAnnotation = AnnotationBase & {
  type: 'stroke'
  points: NormalizedPoint[]
  /** Stroke width in 1000-unit SVG viewBox coordinates (default 4). */
  strokeWidth?: number
}

export type PinAnnotation = AnnotationBase & {
  type: 'pin'
  x: number
  y: number
  text: string
}

export type TextAnnotation = AnnotationBase & {
  type: 'text'
  x: number
  y: number
  text: string
  fontSize?: number
}

export type TimecodeAnnotation = AnnotationBase & {
  type: 'timecode'
  time: number
  text: string
}

/**
 * Fallback shape so annotations of future types (e.g. arrow, rect, region)
 * survive parse -> edit -> serialize round-trips untouched.
 */
export type UnknownAnnotation = AnnotationBase & {
  type: string
  [key: string]: unknown
}

export type MediaAnnotation =
  | StrokeAnnotation
  | PinAnnotation
  | TextAnnotation
  | TimecodeAnnotation
  | UnknownAnnotation

export type AnnotationDocument = {
  v: 1
  items: MediaAnnotation[]
}

export type AnnotationColor = {
  id: string
  hex: string
  en: string
  ru: string
}

export const ANNOTATION_COLORS: readonly AnnotationColor[] = [
  { id: 'red', hex: '#ff4d4f', en: 'Red', ru: 'Красный' },
  { id: 'amber', hex: '#f59e0b', en: 'Amber', ru: 'Жёлтый' },
  { id: 'green', hex: '#22c55e', en: 'Green', ru: 'Зелёный' },
  { id: 'blue', hex: '#3b82f6', en: 'Blue', ru: 'Синий' },
  { id: 'purple', hex: '#a855f7', en: 'Purple', ru: 'Фиолетовый' },
  { id: 'white', hex: '#ffffff', en: 'White', ru: 'Белый' },
] as const

export const DEFAULT_ANNOTATION_COLOR = ANNOTATION_COLORS[0].hex

export const STROKE_WIDTHS = [3, 6, 11] as const
export const DEFAULT_STROKE_WIDTH = STROKE_WIDTHS[1]

export const TEXT_SIZES = [14, 18, 26] as const
export const DEFAULT_TEXT_SIZE = TEXT_SIZES[1]

export type AnnotationLayer = 'overlay' | 'timeline'

export type AnnotationKindSpec<T extends MediaAnnotation = MediaAnnotation> = {
  type: T['type']
  targets: readonly AnnotationTarget[]
  layer: AnnotationLayer
  validate: (raw: Record<string, unknown>) => T | null
}

function clamp01(value: number) {
  return Math.max(0, Math.min(1, value))
}

function round4(value: number) {
  return Math.round(value * 10000) / 10000
}

function round2(value: number) {
  return Math.round(value * 100) / 100
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function sanitizeBase(raw: Record<string, unknown>): AnnotationBase | null {
  if (typeof raw.id !== 'string' || !raw.id) return null
  if (typeof raw.type !== 'string' || !raw.type) return null

  const base: AnnotationBase = {
    id: raw.id,
    type: raw.type,
  }

  if (typeof raw.color === 'string' && raw.color) base.color = raw.color
  if (isFiniteNumber(raw.createdAt)) base.createdAt = raw.createdAt
  if (isFiniteNumber(raw.time) && raw.time >= 0) base.time = round2(raw.time)
  if (isFiniteNumber(raw.endTime) && raw.endTime >= 0) {
    base.endTime = round2(raw.endTime)
  }
  if (typeof raw.text === 'string') base.text = raw.text
  if (raw.meta && typeof raw.meta === 'object' && !Array.isArray(raw.meta)) {
    base.meta = raw.meta as Record<string, unknown>
  }

  return base
}

/**
 * Extensible registry of known annotation kinds.
 * Adding a new annotation kind (e.g. arrow, rect, highlight, region) only
 * requires registering its spec here plus its renderer/tool UI.
 */
export const ANNOTATION_KINDS: Record<string, AnnotationKindSpec> = {
  stroke: {
    type: 'stroke',
    targets: ['image'],
    layer: 'overlay',
    validate(raw): StrokeAnnotation | null {
      const base = sanitizeBase(raw)

      if (!base || !Array.isArray(raw.points)) return null

      const points: NormalizedPoint[] = []

      for (const entry of raw.points) {
        if (
          entry &&
          typeof entry === 'object' &&
          isFiniteNumber((entry as NormalizedPoint).x) &&
          isFiniteNumber((entry as NormalizedPoint).y)
        ) {
          points.push({
            x: round4(clamp01((entry as NormalizedPoint).x)),
            y: round4(clamp01((entry as NormalizedPoint).y)),
          })
        }
      }

      if (points.length < 2) return null

      return {
        ...base,
        type: 'stroke',
        points,
        strokeWidth:
          isFiniteNumber(raw.strokeWidth) && raw.strokeWidth > 0
            ? round2(raw.strokeWidth)
            : DEFAULT_STROKE_WIDTH,
      }
    },
  },
  pin: {
    type: 'pin',
    targets: ['image'],
    layer: 'overlay',
    validate(raw): PinAnnotation | null {
      const base = sanitizeBase(raw)

      if (!base || !isFiniteNumber(raw.x) || !isFiniteNumber(raw.y)) {
        return null
      }

      return {
        ...base,
        type: 'pin',
        x: round4(clamp01(raw.x)),
        y: round4(clamp01(raw.y)),
        text: typeof raw.text === 'string' ? raw.text : '',
      }
    },
  },
  text: {
    type: 'text',
    targets: ['image'],
    layer: 'overlay',
    validate(raw): TextAnnotation | null {
      const base = sanitizeBase(raw)

      if (!base || !isFiniteNumber(raw.x) || !isFiniteNumber(raw.y)) {
        return null
      }

      return {
        ...base,
        type: 'text',
        x: round4(clamp01(raw.x)),
        y: round4(clamp01(raw.y)),
        text: typeof raw.text === 'string' ? raw.text : '',
        fontSize:
          isFiniteNumber(raw.fontSize) && raw.fontSize >= 10 && raw.fontSize <= 72
            ? Math.round(raw.fontSize)
            : DEFAULT_TEXT_SIZE,
      }
    },
  },
  timecode: {
    type: 'timecode',
    targets: ['video', 'audio'],
    layer: 'timeline',
    validate(raw): TimecodeAnnotation | null {
      const base = sanitizeBase(raw)

      if (!base || !isFiniteNumber(raw.time) || raw.time < 0) return null

      const time = round2(raw.time)
      const endTime =
        isFiniteNumber(raw.endTime) && raw.endTime > time
          ? round2(raw.endTime)
          : undefined

      return {
        ...base,
        type: 'timecode',
        time,
        ...(endTime !== undefined ? { endTime } : {}),
        text: typeof raw.text === 'string' ? raw.text : '',
      }
    },
  },
}

export function isStrokeAnnotation(
  entry: MediaAnnotation,
): entry is StrokeAnnotation {
  return entry.type === 'stroke' && Array.isArray((entry as StrokeAnnotation).points)
}

export function isPinAnnotation(entry: MediaAnnotation): entry is PinAnnotation {
  return (
    entry.type === 'pin' &&
    isFiniteNumber((entry as PinAnnotation).x) &&
    isFiniteNumber((entry as PinAnnotation).y)
  )
}

export function isTextAnnotation(
  entry: MediaAnnotation,
): entry is TextAnnotation {
  return (
    entry.type === 'text' &&
    isFiniteNumber((entry as TextAnnotation).x) &&
    isFiniteNumber((entry as TextAnnotation).y)
  )
}

export function isTimecodeAnnotation(
  entry: MediaAnnotation,
): entry is TimecodeAnnotation {
  return entry.type === 'timecode' && isFiniteNumber((entry as TimecodeAnnotation).time)
}

export function emptyAnnotations(): AnnotationDocument {
  return { v: 1, items: [] }
}

export function parseAnnotationsRaw(raw?: string): AnnotationDocument {
  if (!raw) return emptyAnnotations()

  try {
    const parsed: unknown = JSON.parse(raw)

    if (
      !parsed ||
      typeof parsed !== 'object' ||
      !Array.isArray((parsed as { items?: unknown }).items)
    ) {
      return emptyAnnotations()
    }

    const items: MediaAnnotation[] = []

    for (const entry of (parsed as { items: unknown[] }).items) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue

      const record = entry as Record<string, unknown>

      if (typeof record.type !== 'string' || typeof record.id !== 'string') {
        continue
      }

      const spec = ANNOTATION_KINDS[record.type]

      if (spec) {
        const validated = spec.validate(record)

        if (validated) items.push(validated)
      } else {
        // Preserve unknown future annotation kinds verbatim.
        items.push(record as UnknownAnnotation)
      }
    }

    return { v: 1, items }
  } catch {
    return emptyAnnotations()
  }
}

export function parseAnnotations(item?: Item): AnnotationDocument {
  return parseAnnotationsRaw(item?.content?.properties[ANNOTATIONS_PROPERTY_KEY])
}

export function serializeAnnotations(doc: AnnotationDocument): {
  value: string
  bytes: number
  tooLarge: boolean
} {
  if (!doc.items.length) return { value: '', bytes: 0, tooLarge: false }

  const value = JSON.stringify({ v: 1, items: doc.items })
  const bytes = new TextEncoder().encode(value).length

  return { value, bytes, tooLarge: bytes > MAX_ANNOTATIONS_BYTES }
}

/**
 * Ramer-Douglas-Peucker simplification for normalized 0..1 stroke points.
 * Keeps freehand drawings smooth while drastically reducing JSON size.
 */
export function simplifyPoints(
  points: NormalizedPoint[],
  epsilon = 0.0022,
): NormalizedPoint[] {
  if (points.length <= 2) {
    return points.map((p) => ({
      x: round4(clamp01(p.x)),
      y: round4(clamp01(p.y)),
    }))
  }

  let maxDist = 0
  let maxIndex = 0
  const start = points[0]
  const end = points[points.length - 1]
  const dx = end.x - start.x
  const dy = end.y - start.y
  const lenSq = dx * dx + dy * dy

  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i]
    let dist: number

    if (lenSq === 0) {
      dist = Math.hypot(p.x - start.x, p.y - start.y)
    } else {
      const t = Math.max(0, Math.min(1, ((p.x - start.x) * dx + (p.y - start.y) * dy) / lenSq))
      const projX = start.x + t * dx
      const projY = start.y + t * dy

      dist = Math.hypot(p.x - projX, p.y - projY)
    }

    if (dist > maxDist) {
      maxDist = dist
      maxIndex = i
    }
  }

  if (maxDist > epsilon) {
    const left = simplifyPoints(points.slice(0, maxIndex + 1), epsilon)
    const right = simplifyPoints(points.slice(maxIndex), epsilon)

    return [...left.slice(0, -1), ...right]
  }

  return [
    { x: round4(clamp01(start.x)), y: round4(clamp01(start.y)) },
    { x: round4(clamp01(end.x)), y: round4(clamp01(end.y)) },
  ]
}

/** Convert normalized 0..1 points to an SVG path in 0..1000 viewBox space. */
export function strokePathD(points: NormalizedPoint[]): string {
  if (!points.length) return ''

  return points
    .map((point, index) => {
      const x = (point.x * ANNOTATION_VIEWBOX).toFixed(1)
      const y = (point.y * ANNOTATION_VIEWBOX).toFixed(1)

      return (index === 0 ? 'M' : 'L') + x + ' ' + y
    })
    .join(' ')
}

export function formatTimecode(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00'

  const total = Math.floor(seconds)
  const hrs = Math.floor(total / 3600)
  const mins = Math.floor((total % 3600) / 60)
  const secs = total % 60
  const pad = (n: number) => String(n).padStart(2, '0')

  return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${mins}:${pad(secs)}`
}

export function parseTimecode(input: string): number | null {
  const trimmed = input.trim()

  if (!trimmed) return null

  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    const value = Number(trimmed)

    return Number.isFinite(value) && value >= 0 ? round2(value) : null
  }

  const parts = trimmed.split(':')

  if (parts.length < 2 || parts.length > 3) return null

  const numbers = parts.map((part) => Number(part))

  if (numbers.some((n) => !Number.isFinite(n) || n < 0)) return null

  if (parts.length === 2) {
    const [mins, secs] = numbers

    if (secs >= 60) return null

    return round2(mins * 60 + secs)
  }

  const [hrs, mins, secs] = numbers

  if (mins >= 60 || secs >= 60) return null

  return round2(hrs * 3600 + mins * 60 + secs)
}

export function sortTimecodes(
  items: readonly MediaAnnotation[],
): TimecodeAnnotation[] {
  return items
    .filter(isTimecodeAnnotation)
    .sort((a, b) => a.time - b.time || (a.createdAt ?? 0) - (b.createdAt ?? 0))
}

export function formatTimeRange(time: number, endTime?: number): string {
  if (endTime !== undefined && Number.isFinite(endTime) && endTime > time) {
    return `${formatTimecode(time)} - ${formatTimecode(endTime)}`
  }

  return formatTimecode(time)
}

export function findActiveTimecode(
  timecodes: readonly TimecodeAnnotation[],
  currentTime: number,
): string | undefined {
  for (const entry of timecodes) {
    if (
      entry.endTime !== undefined &&
      entry.endTime > entry.time &&
      currentTime >= entry.time - 0.15 &&
      currentTime <= entry.endTime + 0.15
    ) {
      return entry.id
    }
  }

  let active: string | undefined

  for (const entry of timecodes) {
    if (entry.endTime !== undefined && entry.endTime > entry.time) continue
    if (entry.time <= currentTime + 0.25) active = entry.id
    else break
  }

  return active
}

export function annotationCounts(doc: AnnotationDocument) {
  let strokes = 0
  let pins = 0
  let texts = 0
  let timecodes = 0

  for (const item of doc.items) {
    if (isStrokeAnnotation(item)) strokes++
    else if (isPinAnnotation(item)) pins++
    else if (isTextAnnotation(item)) texts++
    else if (isTimecodeAnnotation(item)) timecodes++
  }

  return { strokes, pins, texts, timecodes, total: doc.items.length }
}
