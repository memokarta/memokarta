import { useEffect, useState } from 'react'
import {
  useReactFlow,
  type OnNodesChange,
  type XYPosition,
} from '@xyflow/react'
import type { Board, Item, Placement } from '@/gen/mind/v1/board_pb'
import { boardApi, refreshBoard, uploadFile } from '@/lib/api'
import { useText } from '@/lib/locale'
import { notify, report } from '@/lib/notice'
import {
  bounds,
  contains,
  makeCard,
  shortcutKind,
  vacantSpot,
  type Change,
  type Kind,
  type Tool,
} from './model'
import { arrange } from './layout'
import { useChanges } from './useChanges'
import type { CardNode } from './Card'

type Owner = {
  inspect: (id: string) => void
  search: () => void
  ask?: (places: string[]) => void
}

export function useCanvas(board: Board, actions: Owner) {
  const flow = useReactFlow<CardNode>()
  const t = useText()
  const history = useChanges(board)
  const [tool, setTool] = useState<Tool>('select')
  const [snap, setSnap] = useState(true)
  const [shortcutsOpen, showShortcuts] = useState(false)
  const [ids, select] = useState<string[]>([])
  const [lines, chooseLines] = useState<string[]>([])
  const [moving, move] = useState<Record<string, Partial<Placement>>>({})
  const [editing, edit] = useState<string>()
  const [naming, nameNew] = useState<{
    kind: Kind
    pos: XYPosition
    collectionItemIds?: string[]
  }>()
  const [bookmark, addBookmark] = useState<XYPosition>()
  const [uploading, setUploading] = useState('')
  const selected = board.placements.filter((place) => ids.includes(place.id))
  const items = new Map(board.items.map((item) => [item.id, item]))
  const places = new Map(board.placements.map((place) => [place.id, place]))
  const editable = board.canEdit
  const canCollect =
    selected.length > 0 &&
    selected.length <= 100 &&
    selected.every((p) => items.get(p.itemId)?.kind !== 'collection')

  function commit(change: Change, done?: () => void) {
    if (!editable) return

    history
      .save(change)
      .then(done)
      .catch(() => move({}))
  }

  function center() {
    return flow.screenToFlowPosition({ x: innerWidth / 2, y: innerHeight / 2 })
  }

  function reveal(point: XYPosition) {
    const screen = flow.flowToScreenPosition(point)

    if (
      screen.x < 145 ||
      screen.x > innerWidth - 145 ||
      screen.y < 175 ||
      screen.y > innerHeight - 196
    ) {
      void flow.setCenter(point.x, point.y, {
        zoom: flow.getZoom(),
        duration: 230,
      })
    }
  }

  useEffect(() => {
    let width = innerWidth
    let height = innerHeight

    function resize() {
      const viewport = flow.getViewport()
      void flow.setViewport({
        x: viewport.x + (innerWidth - width) / 2,
        y: viewport.y + (innerHeight - height) / 2,
        zoom: viewport.zoom,
      })
      width = innerWidth
      height = innerHeight
    }

    window.addEventListener('resize', resize)

    return () => window.removeEventListener('resize', resize)
  }, [flow])

  function add(kind: Kind, point?: XYPosition) {
    if (!editable) return

    const pos = point ?? vacantSpot(board, center(), kind)

    setTool('select')

    if (kind === 'bookmark') {
      addBookmark(pos)
      return
    }

    if (['board', 'collection', 'column', 'frame'].includes(kind)) {
      nameNew({ kind, pos })
      return
    }

    const { card, place } = makeCard(kind, pos)

    commit({ create: [card], place: [place] }, () => {
      select([place.id])
      reveal(pos)

      if (['note', 'text', 'checklist'].includes(kind)) edit(place.id)
      else actions.inspect(card.id)
    })
  }

  function collect() {
    if (!editable || !canCollect) return

    nameNew({
      kind: 'collection',
      pos: vacantSpot(board, center(), 'collection'),
      collectionItemIds: [...new Set(selected.map((place) => place.itemId))],
    })
  }

  function createNamed(title: string) {
    if (!naming || !title.trim()) return

    const { card, place } = makeCard(naming.kind, naming.pos, {
      title: title.trim(),
    })

    const create = [{ ...card, collectionItemIds: naming.collectionItemIds }]

    commit({ create, place: [place] }, () => {
      nameNew(undefined)
      select([place.id])
      reveal(naming.pos)

      if (naming.kind === 'collection') actions.inspect(card.id)
    })
  }

  function link(url: string, point = bookmark) {
    if (!point) return

    try {
      const parsed = new URL(url)

      if (!['https:', 'http:'].includes(parsed.protocol)) throw new Error()

      const { card, place } = makeCard('bookmark', point, {
        url: parsed.href,
        title: parsed.hostname,
      })

      commit({ create: [card], place: [place] }, () => {
        addBookmark(undefined)
        select([place.id])
        reveal(point)
      })
    } catch {
      notify(t('Enter a valid web link.', 'Введите корректную ссылку.'))
    }
  }

  async function upload(files: File[], drop?: XYPosition) {
    if (!editable || !files.length) return

    if (uploading) {
      notify(
        t(
          'Wait for the current upload to finish.',
          'Дождитесь окончания загрузки.',
        ),
      )
      return
    }

    if (files.some((file) => !file.size || file.size > 16 * 1024 * 1024)) {
      notify(
        t(
          'Choose non-empty files up to 16 MB each.',
          'Выберите непустые файлы до 16 МБ каждый.',
        ),
      )
      return
    }

    const origin = drop ?? center()
    const cards: ReturnType<typeof makeCard>[] = []

    try {
      for (const [index, file] of files.entries()) {
        setUploading(
          t('Uploading', 'Загрузка') + ' ' + (index + 1) + '/' + files.length,
        )

        const asset = await uploadFile(board.workspaceId, file)
        const kind = asset.type.startsWith('image/') ? 'image' : 'file'
        const point =
          drop && index === 0
            ? drop
            : vacantSpot(
                board,
                origin,
                kind,
                cards.map(({ place }) => place),
              )

        cards.push(
          makeCard(
            kind,
            point,
            { title: asset.name },
            asset.id,
          ),
        )
      }

      const create = cards.map(({ card }) => card)
      const place = cards.map(({ place }) => place)

      commit({ create, place }, () => {
        select(place.map(({ id }) => id))

        if (!drop) {
          const first = place[0]

          reveal({
            x: first.x + first.width / 2,
            y: first.y + first.height / 2,
          })
        }
      })
    } finally {
      setUploading('')
    }
  }

  function branch(parent: Placement) {
    const children = board.connections.filter(
      (edge) => edge.source === parent.id,
    )
    const point = vacantSpot(
      board,
      {
        x: parent.x + parent.width + 226,
        y: parent.y + parent.height / 2 + children.length * 220,
      },
      'note',
    )
    const { card, place } = makeCard('note', point)

    commit(
      {
        create: [card],
        place: [place],
        connect: [
          {
            id: crypto.randomUUID(),
            source: parent.id,
            target: place.id,
            semantic: true,
          },
        ],
      },
      () => {
        select([place.id])
        edit(place.id)
        reveal({ x: place.x + place.width / 2, y: place.y + place.height / 2 })
      },
    )
  }

  function remove() {
    if (!ids.length && !lines.length) return

    commit({ remove: ids, disconnect: lines }, () => {
      select([])
      chooseLines([])
    })
  }

  function group() {
    const box = bounds(selected)
    const { card, place } = makeCard('frame', { x: box.x, y: box.y })

    Object.assign(place, {
      x: box.x - 26,
      y: box.y - 62,
      width: box.width + 52,
      height: box.height + 88,
    })
    commit(
      {
        create: [card],
        place: [place, ...selected.map((p) => ({ ...p, groupId: place.id }))],
      },
      () => select([place.id]),
    )
  }

  function moveFinished(nodes: Pick<CardNode, 'id' | 'position'>[]) {
    if (!editable || !nodes.length) return

    const updates = new Map<string, Placement>()

    for (const node of nodes) {
      const original = places.get(node.id)

      if (!original) continue

      const { x, y } = node.position
      const moved = { ...original, x, y }
      const kind = items.get(original.itemId)?.kind

      if (!['frame', 'column'].includes(kind ?? '')) {
        const group = board.placements.find(
          (p) =>
            p.id !== node.id &&
            ['column', 'frame'].includes(items.get(p.itemId)?.kind ?? '') &&
            contains(p, {
              x: x + original.width / 2,
              y: y + original.height / 2,
            }),
        )
        moved.groupId = group?.id ?? ''
      }

      updates.set(node.id, moved)
    }

    for (const [id, moved] of updates) {
      const previous = places.get(id)!

      for (const child of board.placements.filter(
        (p) => p.groupId === id && !updates.has(p.id),
      )) {
        updates.set(child.id, {
          ...child,
          x: child.x + moved.x - previous.x,
          y: child.y + moved.y - previous.y,
        })
      }
    }

    commit({ place: [...updates.values()] }, () => move({}))
  }

  const onNodesChange: OnNodesChange<CardNode> = (changes) => {
    const selection = changes.getByType('select')

    if (selection.length) {
      select((previous) => {
        const next = new Set(previous)

        for (const entry of selection) {
          if (entry.selected) next.add(entry.id)
          else next.delete(entry.id)
        }

        return [...next]
      })
    }

    const finished: Pick<CardNode, 'id' | 'position'>[] = []
    const patch: Record<string, Partial<Placement>> = {}

    for (const change of changes) {
      if (change.type === 'position' && change.position) {
        patch[change.id] = { ...patch[change.id], ...change.position }

        if (change.dragging === false) {
          finished.push({ id: change.id, position: change.position })
        }
      } else if (
        change.type === 'dimensions' &&
        change.resizing &&
        change.dimensions
      ) {
        patch[change.id] = { ...patch[change.id], ...change.dimensions }
      }
    }

    if (Object.keys(patch).length)
      move((previous) => {
        const next = { ...previous }

        for (const [id, delta] of Object.entries(patch))
          next[id] = { ...next[id], ...delta }

        return next
      })

    if (finished.length) moveFinished(finished)
  }

  function toggle(item: Item, index: number) {
    const lines = item.content!.text.split('\n').filter(Boolean)
    const line = lines[index]
    lines[index] = line.startsWith('[x] ') ? line.slice(4) : '[x] ' + line

    void boardApi
      .updateItem({
        id: item.id,
        version: item.version,
        content: { ...item.content!, text: lines.join('\n') },
      })
      .then(() => refreshBoard(board.board!.id))
      .catch(report)
  }

  useEffect(() => {
    function blocked() {
      return document.querySelector(
        '[role=dialog], [role=menu], input:focus, textarea:focus, [contenteditable=true]:focus',
      )
    }

    function keydown(event: KeyboardEvent) {
      if (blocked() || event.isComposing || event.defaultPrevented) return

      const key = /^Key[A-Z]$/.test(event.code)
        ? event.code.slice(3).toLowerCase()
        : event.key.toLowerCase()
      const modifier = event.metaKey || event.ctrlKey

      if (modifier && key === 'k') {
        event.preventDefault()
        actions.search()
        return
      }

      if (!editable) return

      if (modifier && (key === 'z' || key === 'y')) {
        event.preventDefault()

        if (event.shiftKey || key === 'y') history.redo()
        else history.undo()

        return
      }

      if (modifier && key === 'a') {
        event.preventDefault()
        select(board.placements.map((place) => place.id))
        chooseLines([])
        return
      }

      if (modifier || event.altKey || event.repeat) return

      if (key === 'escape') {
        setTool('select')
        select([])
        chooseLines([])
      }

      if (key === 'delete' || key === 'backspace') remove()
      if (
        key === 'enter' &&
        selected.length === 1 &&
        !document.querySelector('button:focus')
      )
        actions.inspect(selected[0].itemId)
      if (key === '?') showShortcuts(true)
      if (key === 'h') setTool('hand')
      if (key === 'v') setTool('select')
      if (key === 'p') setTool('draw')
      if (key === '1') void flow.fitView({ duration: 260, maxZoom: 1 })

      const kind = shortcutKind(key)

      if (kind) add(kind)
    }

    function paste(event: ClipboardEvent) {
      if (blocked() || !editable || !event.clipboardData) return

      const files = Array.from(event.clipboardData.files)
      const text = event.clipboardData.getData('text/plain')

      if (files.length) {
        void upload(files).catch(report)
      } else if (/^https?:\/\/\S+$/.test(text)) {
        link(text, vacantSpot(board, center(), 'bookmark'))
      } else if (text.trim()) {
        const { card, place } = makeCard(
          'note',
          vacantSpot(board, center(), 'note'),
          { text },
        )
        commit({ create: [card], place: [place] })
      }
    }

    window.addEventListener('keydown', keydown)
    window.addEventListener('paste', paste)

    return () => {
      window.removeEventListener('keydown', keydown)
      window.removeEventListener('paste', paste)
    }
  })

  return {
    items,
    editing,
    edit,
    naming,
    nameNew,
    canCollect,
    collect,
    createNamed,
    tool,
    setTool,
    history,
    ids,
    select,
    lines,
    chooseLines,
    moving,
    selected,
    onNodesChange,
    commit,
    remove,
    shortcutsOpen,
    showShortcuts,
    add,
    toggle,
    branch,
    group,
    snap,
    setSnap,
    bookmark,
    addBookmark,
    link,
    uploading,
    upload: (files: File[], point?: XYPosition) =>
      void upload(files, point).catch(report),
    resize: (place: Placement) => commit({ place: [place] }, () => move({})),
    align: () =>
      commit({ place: selected.map((p) => ({ ...p, x: bounds(selected).x })) }),
    layout: () =>
      void arrange(selected, board.connections)
        .then((place) => commit({ place }))
        .catch(report),
  }
}
