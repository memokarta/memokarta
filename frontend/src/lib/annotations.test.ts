import { describe, expect, it } from 'vitest'
import {
  annotationCounts,
  findActiveTimecode,
  formatTimeRange,
  formatTimecode,
  parseAnnotationsRaw,
  parseTimecode,
  serializeAnnotations,
  simplifyPoints,
  sortTimecodes,
  strokePathD,
  type AnnotationDocument,
} from './annotations'

describe('annotations', () => {
  it('round-trips strokes, pins, timecodes, and preserves unknown future types', () => {
    const doc: AnnotationDocument = {
      v: 1,
      items: [
        {
          id: 's1',
          type: 'stroke',
          color: '#ff4d4f',
          strokeWidth: 6,
          points: [
            { x: 0.1, y: 0.2 },
            { x: 0.5, y: 0.6 },
          ],
        },
        {
          id: 'p1',
          type: 'pin',
          color: '#3b82f6',
          x: 0.35,
          y: 0.72,
          text: 'Fix shadow here',
        },
        {
          id: 'txt1',
          type: 'text',
          color: '#ffffff',
          x: 0.5,
          y: 0.2,
          text: 'Main entrance',
          fontSize: 26,
        },
        {
          id: 't1',
          type: 'timecode',
          color: '#22c55e',
          time: 83.5,
          text: 'Boss phase transition',
        },
        {
          id: 'future1',
          type: 'arrow',
          color: '#f59e0b',
          from: { x: 0.1, y: 0.1 },
          to: { x: 0.9, y: 0.9 },
        },
      ],
    }

    const serialized = serializeAnnotations(doc)
    expect(serialized.tooLarge).toBe(false)

    const parsed = parseAnnotationsRaw(serialized.value)
    expect(parsed.items).toHaveLength(5)
    expect(parsed.items[4]).toMatchObject({
      id: 'future1',
      type: 'arrow',
      from: { x: 0.1, y: 0.1 },
      to: { x: 0.9, y: 0.9 },
    })
    expect(annotationCounts(parsed)).toEqual({
      strokes: 1,
      pins: 1,
      texts: 1,
      timecodes: 1,
      total: 5,
    })
  })

  it('simplifies collinear stroke points while preserving corners', () => {
    const points = [
      { x: 0, y: 0 },
      { x: 0.25, y: 0 },
      { x: 0.5, y: 0 },
      { x: 0.5, y: 0.5 },
      { x: 0.5, y: 1 },
    ]
    const simplified = simplifyPoints(points, 0.005)
    expect(simplified).toEqual([
      { x: 0, y: 0 },
      { x: 0.5, y: 0 },
      { x: 0.5, y: 1 },
    ])
    expect(strokePathD(simplified)).toBe('M0.0 0.0 L500.0 0.0 L500.0 1000.0')
  })

  it('formats and parses timecodes across seconds, minutes, and hours', () => {
    expect(formatTimecode(0)).toBe('0:00')
    expect(formatTimecode(65.8)).toBe('1:05')
    expect(formatTimecode(3661)).toBe('1:01:01')

    expect(parseTimecode('1:05')).toBe(65)
    expect(parseTimecode('1:01:01')).toBe(3661)
    expect(parseTimecode('42.5')).toBe(42.5)
    expect(parseTimecode('1:75')).toBeNull()
    expect(parseTimecode('abc')).toBeNull()
  })

  it('sorts timecodes chronologically and finds the active timecode or range', () => {
    const sorted = sortTimecodes([
      { id: 'b', type: 'timecode', time: 45, endTime: 60, text: 'Range' },
      { id: 'a', type: 'timecode', time: 10, text: 'First' },
      { id: 'c', type: 'timecode', time: 90, text: 'Third' },
    ])

    expect(sorted.map((item) => item.id)).toEqual(['a', 'b', 'c'])
    expect(formatTimeRange(45, 60)).toBe('0:45 - 1:00')
    expect(formatTimeRange(10)).toBe('0:10')
    expect(findActiveTimecode(sorted, 4)).toBeUndefined()
    expect(findActiveTimecode(sorted, 10)).toBe('a')
    expect(findActiveTimecode(sorted, 50)).toBe('b')
    expect(findActiveTimecode(sorted, 70)).toBe('a')
    expect(findActiveTimecode(sorted, 120)).toBe('c')
  })
})
