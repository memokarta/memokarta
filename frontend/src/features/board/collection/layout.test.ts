import { expect, test } from 'vitest'
import { gap, pack, stride } from './layout'

const heights = Array.from(
  { length: 151 },
  (_, index) => 70 + ((index * 37) % 310),
)

test('cloud grows in every direction without moving earlier cards relative to each other', () => {
  const { points } = pack(heights)
  const first = points[0]

  expect(points.some((p) => p.x < first.x)).toBe(true)
  expect(points.some((p) => p.x > first.x)).toBe(true)
  expect(points.some((p) => p.y < first.y)).toBe(true)
  expect(points.some((p) => p.y > first.y)).toBe(true)

  const earlier = pack(heights.slice(0, 40)).points

  for (const [index, point] of earlier.entries()) {
    expect(points[index].x - point.x).toBe(first.x - earlier[0].x)
    expect(points[index].y - point.y).toBe(first.y - earlier[0].y)
  }
})

test.each([undefined, 5])('cards stay separated with %s columns', (columns) => {
  const { points, width, height } = pack(heights, columns)

  for (const [index, point] of points.entries()) {
    expect(point.x + stride - gap).toBeLessThanOrEqual(width)
    expect(point.y + point.height).toBeLessThanOrEqual(height)

    for (const other of points.slice(index + 1)) {
      if (point.x !== other.x) continue

      expect(
        point.y + point.height + gap <= other.y ||
          other.y + other.height + gap <= point.y,
      ).toBe(true)
    }
  }
})
