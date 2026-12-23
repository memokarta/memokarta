import { create } from '@bufbuild/protobuf'
import { Position } from '@xyflow/react'
import { describe, expect, it } from 'vitest'
import { BoardSchema, CardFieldSchema, ItemSchema } from '@/gen/mind/v1/board_pb'
import {
  connectionAutoPorts,
  edgeSides,
  groupFieldRuns,
  splitTrailingLinks,
} from './blocks'
import { cardHandles } from './Card'

describe('edge routing', () => {
  it('routes facing sides for horizontal and vertical arrangements', () => {
    expect(
      edgeSides(
        { x: 0, y: 0, width: 240, height: 120 },
        { x: 360, y: 0, width: 240, height: 120 },
      ),
    ).toEqual(['right', 'left'])

    expect(
      edgeSides(
        { x: 360, y: 0, width: 240, height: 120 },
        { x: 0, y: 0, width: 240, height: 120 },
      ),
    ).toEqual(['left', 'right'])

    expect(
      edgeSides(
        { x: 0, y: 0, width: 240, height: 120 },
        { x: 20, y: 220, width: 240, height: 120 },
      ),
    ).toEqual(['bottom', 'top'])

    expect(
      edgeSides(
        { x: 20, y: 220, width: 240, height: 120 },
        { x: 0, y: 0, width: 240, height: 120 },
      ),
    ).toEqual(['top', 'bottom'])
  })

  it('keeps fixed Right/Left ports for covers and explicit offsets', () => {
    expect(
      edgeSides(
        { x: 400, y: 0, width: 240, height: 120 },
        { x: 0, y: 0, width: 240, height: 120 },
        { fixedSource: true, fixedTarget: false },
      ),
    ).toEqual(['right', 'right'])

    expect(
      edgeSides(
        { x: 400, y: 0, width: 240, height: 120 },
        { x: 0, y: 0, width: 240, height: 120 },
        { fixedSource: true, fixedTarget: true },
      ),
    ).toEqual(['right', 'left'])
  })

  it('creates auto-ports only for non-default sides', () => {
    const noteA = create(ItemSchema, { id: 'ia', kind: 'note' })
    const noteB = create(ItemSchema, { id: 'ib', kind: 'note' })
    const cover = create(ItemSchema, {
      id: 'ic',
      kind: 'image',
      content: { properties: { display: 'cover' } },
    })
    const items = new Map([
      [noteA.id, noteA],
      [noteB.id, noteB],
      [cover.id, cover],
    ])
    const board = create(BoardSchema, {
      placements: [
        { id: 'pa', itemId: 'ia', x: 400, y: 0, width: 200, height: 120 },
        { id: 'pb', itemId: 'ib', x: 0, y: 0, width: 200, height: 120 },
        { id: 'pc', itemId: 'ic', x: 700, y: 0, width: 220, height: 400 },
      ],
      connections: [
        // Standard Left-to-Right: uses default handles, no auto-ports needed.
        { id: 'e-lr', source: 'pb', target: 'pa' },
        // Standard Right-to-Left: uses auto:source:left -> auto:target:right.
        { id: 'e-rl', source: 'pa', target: 'pb' },
        // Cover source with explicit target offset: no auto-ports.
        { id: 'e-cover', source: 'pc', target: 'pb', targetOffset: 0.5 },
      ],
    })

    const { handles, routes } = connectionAutoPorts(board, items)

    expect(routes.get('e-lr')).toBeUndefined()
    expect(routes.get('e-rl')).toEqual({
      sourceHandle: 'auto:source:left',
      targetHandle: 'auto:target:right',
    })
    expect(routes.get('e-cover')).toBeUndefined()
    expect(handles.get('pa')).toEqual([
      { id: 'auto:source:left', type: 'source', side: 'left' },
    ])
    expect(handles.get('pb')).toEqual([
      { id: 'auto:target:right', type: 'target', side: 'right' },
    ])
    expect(handles.get('pc')).toBeUndefined()
  })

  it('positions auto-port handles on exact card border midpoints', () => {
    const result = cardHandles(200, 100, [], [
      { id: 'auto:source:bottom', type: 'source', side: 'bottom' },
      { id: 'auto:target:top', type: 'target', side: 'top' },
    ])

    const bottom = result?.find((h) => h.id === 'auto:source:bottom')
    const top = result?.find((h) => h.id === 'auto:target:top')

    expect(bottom).toMatchObject({ position: Position.Bottom, x: 99, y: 99 })
    expect(top).toMatchObject({ position: Position.Top, x: 99, y: -1 })
  })
})

describe('field link composition', () => {
  const field = (patch: Parameters<typeof create<typeof CardFieldSchema>>[1]) =>
    create(CardFieldSchema, patch)

  it('splits trailing pure link fields for the card footer while keeping cited or mid-list links in order', () => {
    const status = field({ name: 'Status', kind: 'status', value: 'Done' })
    const midLink = field({ name: 'Mid', kind: 'link', value: 'https://example.org/mid' })
    const code = field({ name: 'Rule', kind: 'code', value: 'x >= 5' })
    const citedLink = field({
      name: 'Cited',
      kind: 'link',
      value: 'https://example.org/cited',
      sourceUrl: 'https://example.org/source',
    })
    const tailA = field({ name: 'MR !9', kind: 'link', value: 'https://example.org/mr/9' })
    const tailB = field({ name: 'Spec', kind: 'link', value: 'https://example.org/spec' })

    expect(splitTrailingLinks([status, midLink, code, tailA, tailB])).toEqual({
      body: [status, midLink, code],
      footerLinks: [tailA, tailB],
    })

    expect(splitTrailingLinks([status, citedLink, tailA])).toEqual({
      body: [status, citedLink],
      footerLinks: [tailA],
    })
  })

  it('groups consecutive pure link fields into horizontal runs', () => {
    const status = field({ name: 'Status', kind: 'status', value: 'Done' })
    const linkA = field({ name: 'Doc A', kind: 'link', value: 'https://example.org/a' })
    const linkB = field({ name: 'Doc B', kind: 'link', value: 'https://example.org/b' })
    const owner = field({ name: 'Owner', kind: 'badge', value: 'Core' })

    expect(groupFieldRuns([status, linkA, linkB, owner])).toEqual([
      { kind: 'field', field: status },
      { kind: 'links', fields: [linkA, linkB] },
      { kind: 'field', field: owner },
    ])
  })
})
