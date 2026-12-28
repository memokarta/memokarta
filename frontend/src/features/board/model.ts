import type { MessageInitShape } from '@bufbuild/protobuf'
import type { XYPosition } from '@xyflow/react'
import {
  type ApplyChangesRequestSchema,
  type Board,
  type ContentSchema,
  type Item,
  type Placement,
} from '@/gen/mind/v1/board_pb'
import type { Translate } from '@/lib/locale'
import {
  AlignLeft,
  Archive,
  CheckSquare,
  File,
  FileText,
  Frame,
  Image,
  Kanban,
  Columns3,
  CopyCheck,
  List,
  PanelsTopLeft,
  AppWindow,
  Link2,
  Pencil,
  Shapes,
  StickyNote,
  Table2,
  Type,
} from 'lucide-react'

export type Change = Omit<
  Extract<
    MessageInitShape<typeof ApplyChangesRequestSchema>,
    { $typeName?: never }
  >,
  'operationId' | 'boardId' | '$typeName' | '$unknown'
>
export type Fields = MessageInitShape<typeof ContentSchema>

// React Flow interprets numeric padding in CSS pixels.
export function boardFit(legend = false) {
  const narrow = window.matchMedia('(max-width: 1090px)').matches
  const inset = legend && window.matchMedia('(min-width: 760px)').matches

  return {
    includeHiddenNodes: true,
    padding: {
      top: 82,
      bottom: narrow ? 154 : 100,
      x: '5%' as const,
      left: inset ? 324 : undefined,
    },
    maxZoom: narrow ? 1 : 1.15,
  }
}

export const kinds = {
  note: {
    label: ['Note', 'Заметка'],
    icon: StickyNote,
    width: 246,
    height: 188,
    color: 'lemon',
  },
  document: {
    label: ['Document', 'Документ'],
    icon: FileText,
    width: 280,
    height: 260,
    color: 'paper',
  },
  board: {
    label: ['Board', 'Доска'],
    icon: Archive,
    width: 226,
    height: 158,
    color: 'sky',
  },
  bookmark: {
    label: ['Link', 'Ссылка'],
    icon: Link2,
    width: 300,
    height: 72,
    color: 'paper',
  },
  image: {
    label: ['Image', 'Изображение'],
    icon: Image,
    width: 300,
    height: 236,
    color: 'paper',
  },
  file: {
    label: ['File', 'Файл'],
    icon: File,
    width: 254,
    height: 112,
    color: 'paper',
  },
  checklist: {
    label: ['Checklist', 'Список задач'],
    icon: CheckSquare,
    width: 250,
    height: 194,
    color: 'paper',
  },
  text: {
    label: ['Text', 'Текст'],
    icon: Type,
    width: 242,
    height: 80,
    color: 'paper',
  },
  record: {
    label: ['Card', 'Карточка'],
    icon: AlignLeft,
    width: 252,
    height: 180,
    color: 'coral',
  },
  derivative: {
    label: ['Snapshot', 'Снимок карточки'],
    icon: CopyCheck,
    width: 320,
    height: 204,
    color: 'paper',
  },
  collection: {
    label: ['Collection', 'Коллекция'],
    icon: Table2,
    width: 284,
    height: 170,
    color: 'lime',
  },
  drawing: {
    label: ['Drawing', 'Рисунок'],
    icon: Pencil,
    width: 200,
    height: 160,
    color: 'ink',
  },
  frame: {
    label: ['Frame', 'Рамка'],
    icon: Frame,
    width: 620,
    height: 418,
    color: 'paper',
  },
  tab_view: {
    label: ['Tabbed frame', 'Область с вкладками'],
    icon: AppWindow,
    width: 640,
    height: 418,
    color: 'paper',
  },
  tabs: {
    label: ['Navigation', 'Навигация'],
    icon: PanelsTopLeft,
    width: 460,
    height: 48,
    color: 'paper',
  },
  list: {
    label: ['List', 'Список'],
    icon: List,
    width: 340,
    height: 264,
    color: 'paper',
  },
  columns: {
    label: ['Columns', 'Колонки'],
    icon: Columns3,
    width: 760,
    height: 304,
    color: 'paper',
  },
  column: {
    label: ['Column', 'Колонка'],
    icon: Kanban,
    width: 304,
    height: 520,
    color: 'paper',
  },
  shape: {
    label: ['Shape', 'Фигура'],
    icon: Shapes,
    width: 162,
    height: 144,
    color: 'sky',
  },
} as const

export type Kind = keyof typeof kinds
export type Tool = 'select' | 'hand' | 'draw' | 'lasso'

export function defaultTool(): Tool {
  if (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(max-width: 719px), (pointer: coarse)').matches
  ) {
    return 'hand'
  }

  return 'select'
}

export const shortcuts: Partial<Record<Kind, string>> = {
  note: 'N',
  document: 'D',
  text: 'T',
  board: 'B',
  bookmark: 'L',
  checklist: 'C',
  shape: 'S',
}

export function inlineField(kind: string) {
  switch (kind) {
    case 'note':
    case 'record':
    case 'checklist':
    case 'text':
      return 'text'
    case 'bookmark':
      return 'url'
    case 'derivative':
    case 'tabs':
    case 'tab_view':
    case 'drawing':
    case 'file':
    case 'image':
      return undefined
    default:
      return 'title'
  }
}

export function webLink(value: string) {
  const url = value.trim()
  const address = /^[a-z][a-z0-9+.-]*:/i.test(url) ? url : 'https://' + url

  try {
    const parsed = new URL(address)

    if (!['https:', 'http:'].includes(parsed.protocol)) return
    if (!parsed.hostname || /[%\s]/.test(parsed.hostname)) return

    return parsed
  } catch {
    return undefined
  }
}

export function shortcutKind(key: string) {
  return (Object.keys(shortcuts) as Kind[]).find(
    (kind) => shortcuts[kind] === key.toUpperCase(),
  )
}

export const colors = [
  'paper',
  'lemon',
  'sky',
  'lime',
  'coral',
  'rose',
  'ink',
] as const

export function kindName(kind: string, t: Translate) {
  const [en, ru] = (kinds[kind as Kind] || kinds.record).label

  return t(en, ru)
}

export function title(item: Item, t: Translate) {
  if (item.kind === 'board' && !item.parent && item.content?.title === 'Home') {
    return t('Home', 'Главная')
  }

  return item.content?.title || kindName(item.kind, t)
}

export function defaultLayer(kind: string) {
  return ['frame', 'column', 'tab_view'].includes(kind) ? -1 : 0
}

export function makeCard(
  kind: Kind,
  point: XYPosition,
  content: Fields = {},
  assetId = '',
  size: Size = kinds[kind],
) {
  const { width, height } = size
  const { color } = kinds[kind]
  const itemId = crypto.randomUUID()
  const card = {
    id: itemId,
    kind,
    assetId,
    content: { color, ...content },
  }
  const place = {
    id: crypto.randomUUID(),
    itemId,
    x: Math.round(point.x) - width / 2,
    y: Math.round(point.y) - height / 2,
    width: Number(width),
    height: Number(height),
    layer: defaultLayer(kind),
    groupId: '',
    tabId: '',
  }

  return { card, place }
}

export function inverse(board: Board, change: Change): Change {
  const moved = new Set(change.place?.map((p) => p.id))
  const removed = new Set(change.remove)
  const updated = new Set(change.connect?.map((e) => e.id))
  const disconnected = new Set(change.disconnect)

  return {
    pick: change.pick
      ? {
          collectionId: change.pick.collectionId,
          itemId: change.pick.itemId,
          remove: !change.pick.remove,
        }
      : undefined,
    remove: change.place
      ?.filter((p) => !board.placements.some((before) => before.id === p.id))
      .map((p) => p.id!),
    place: board.placements.filter(
      (p) => moved.has(p.id) || removed.has(p.id) || removed.has(p.groupId),
    ),
    disconnect: change.connect
      ?.filter((e) => !board.connections.some((before) => before.id === e.id))
      .map((e) => e.id!),
    connect: board.connections.filter(
      (e) =>
        updated.has(e.id) ||
        disconnected.has(e.id) ||
        removed.has(e.source) ||
        removed.has(e.target),
    ),
  }
}

export function bounds(places: Placement[]) {
  const x = Math.min(...places.map((p) => p.x))
  const y = Math.min(...places.map((p) => p.y))
  const width = Math.max(...places.map((p) => p.x + p.width)) - x
  const height = Math.max(...places.map((p) => p.y + p.height)) - y

  return { x, y, width, height }
}

export function contains(parent: Placement, child: XYPosition) {
  return (
    child.x >= parent.x &&
    child.x <= parent.x + parent.width &&
    child.y >= parent.y &&
    child.y <= parent.y + parent.height
  )
}

type Size = Pick<Placement, 'width' | 'height'>
type Rectangle = Pick<Placement, 'x' | 'y' | 'width' | 'height'>

export function vacantSpot(
  board: Board,
  point: XYPosition,
  kind: Kind,
  reserved: Rectangle[] = [],
  size: Size = kinds[kind],
) {
  const { width, height } = size
  const containers = new Set(
    board.items
      .filter((item) => item.kind === 'frame' || item.kind === 'column')
      .map((item) => item.id),
  )
  const blocked = [
    ...board.placements.filter((p) => !containers.has(p.itemId)),
    ...reserved,
  ]

  function fits({ x, y }: XYPosition) {
    return blocked.every(
      (p) =>
        p.x + p.width + 24 <= x - width / 2 ||
        x + width / 2 + 24 <= p.x ||
        p.y + p.height + 24 <= y - height / 2 ||
        y + height / 2 + 24 <= p.y,
    )
  }

  if (fits(point)) return point

  for (let distance = 1; distance <= blocked.length + 1; distance++) {
    for (let i = 0; i < distance * 8; i++) {
      const angle = (Math.PI * 2 * i) / (distance * 8)
      const candidate = {
        x: point.x + Math.round(Math.cos(angle) * distance * (width + 44)),
        y: point.y + Math.round(Math.sin(angle) * distance * (height + 44)),
      }

      if (fits(candidate)) return candidate
    }
  }

  return point
}
