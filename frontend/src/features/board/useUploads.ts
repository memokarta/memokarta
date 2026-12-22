import { useState } from 'react'
import type { XYPosition } from '@xyflow/react'
import type { Board } from '@/gen/mind/v1/board_pb'
import { uploadFile } from '@/lib/api'
import { useText } from '@/lib/locale'
import { report, warn } from '@/lib/notice'
import { measureImage } from './imageSize'
import { kinds, makeCard, vacantSpot, type Change } from './model'
import type { UploadNode } from './UploadTile'

type Tile = XYPosition & {
  id: string
  width: number
  height: number
  busy: boolean
}

type Options = {
  board: Board
  center: () => XYPosition
  reveal: (point: XYPosition) => void
  groupAt: (point: XYPosition) => string
  save: (change: Change) => Promise<void>
  select: (ids: string[]) => void
}

export function useUploads({
  board,
  center,
  reveal,
  groupAt,
  save,
  select,
}: Options) {
  const t = useText()
  const [tiles, setTiles] = useState<Tile[]>([])

  function update(id: string, patch: XYPosition | { busy: boolean }) {
    setTiles((current) =>
      current.map((tile) => (tile.id === id ? { ...tile, ...patch } : tile)),
    )
  }

  function remove(id: string) {
    setTiles((current) => current.filter((tile) => tile.id !== id))
  }

  function add(drop?: XYPosition) {
    const { width, height } = kinds.image
    const point = drop ?? vacantSpot(
      board,
      center(),
      'image',
      tiles,
    )
    const tile = {
      id: crypto.randomUUID(),
      x: point.x - width / 2,
      y: point.y - height / 2,
      width,
      height,
      busy: false,
    }

    setTiles((current) => [...current, tile])
    select([])

    if (!drop) reveal(point)

    return tile
  }

  async function attach(files: File[], tile: Tile) {
    if (!board.canEdit || tile.busy || !files.length) return

    if (files.some((file) => !file.size || file.size > 16 * 1024 * 1024)) {
      warn(
        t(
          'Choose non-empty files up to 16 MB each.',
          'Выберите непустые файлы до 16 МБ каждый.',
        ),
      )

      return
    }

    const origin = {
      x: tile.x + tile.width / 2,
      y: tile.y + tile.height / 2,
    }
    const cards: ReturnType<typeof makeCard>[] = []
    const otherTiles = tiles.filter((entry) => entry.id !== tile.id)

    update(tile.id, { busy: true })

    try {
      for (const file of files) {
        const asset = await uploadFile(board.workspaceId, file)
        const image = asset.type.startsWith('image/')
        const kind = image ? 'image' : 'file'
        const size = image ? await measureImage(file) : kinds.file
        const previous = cards.at(-1)?.place
        const point = previous
          ? vacantSpot(
              board,
              {
                x: previous.x + previous.width + size.width / 2 + 32,
                y: origin.y,
              },
              kind,
              [...otherTiles, ...cards.map(({ place }) => place)],
              size,
            )
          : origin
        const entry = makeCard(
          kind,
          point,
          { title: asset.name },
          asset.id,
          size,
        )

        entry.place.groupId = groupAt(point)
        cards.push(entry)
      }

      const create = cards.map(({ card }) => card)
      const place = cards.map(({ place }) => place)

      await save({ create, place })
      remove(tile.id)
      select(place.map(({ id }) => id))
    } catch (error) {
      update(tile.id, { busy: false })
      report(error)
    }
  }

  const nodes: UploadNode[] = board.canEdit
    ? tiles.map((tile) => ({
        id: tile.id,
        type: 'upload',
        position: { x: tile.x, y: tile.y },
        width: tile.width,
        height: tile.height,
        zIndex: 2,
        selectable: false,
        connectable: false,
        draggable: !tile.busy,
        focusable: false,
        data: {
          busy: tile.busy,
          attach: (files) => void attach(files, tile),
          remove: () => remove(tile.id),
        },
      }))
    : []

  return {
    add,
    nodes,
    tiles,
    move: update,
    upload(files: File[], point?: XYPosition) {
      if (files.length && board.canEdit) void attach(files, add(point))
    },
  }
}
