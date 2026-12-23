import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router'
import {
  useReactFlow,
  type OnNodesChange,
  type XYPosition,
} from '@xyflow/react'
import type { Board, Placement } from '@/gen/mind/v1/board_pb'
import { useText } from '@/lib/locale'
import { warn, report } from '@/lib/notice'
import {
  boardFit,
  bounds,
  contains,
  makeCard,
  shortcutKind,
  vacantSpot,
  webLink,
  inlineField,
  type Change,
  type Fields,
  type Kind,
  type Tool,
} from './model'
import { displayOf } from './blocks'
import { arrange } from './layout'
import {
  inPanel,
  initialTabs,
  panelAt,
  selectedTab,
  visibleTabs,
  type TabSelection,
} from './tabView'
import { useUploads } from './useUploads'
import type { UploadNode } from './UploadTile'
import { useChanges, useCardEdits } from './useChanges'
import type { CardNode } from './Card'

export type CanvasNode = CardNode | UploadNode

type Owner = {
  legend: boolean
  inspect: (id: string) => void
  search: () => void
}

type CardDraft = {
  kind: Kind
  point?: XYPosition
  collectionItemIds?: string[]
}

function createHeightPatcher() {
  const cache = new WeakMap<Placement, { height: number; place: Placement }>()

  return (source: Board, heights?: Map<string, number>) => {
    if (!heights || !heights.size) return source

    let changed = false
    const placements = source.placements.map((place) => {
      const height = place.autoHeight ? heights.get(place.id) : undefined

      if (!height || height === place.height) return place

      changed = true
      const cached = cache.get(place)

      if (cached && cached.height === height) return cached.place

      const next = { ...place, height }

      cache.set(place, { height, place: next })

      return next
    })

    return changed ? { ...source, placements } : source
  }
}

export function useCanvas(source: Board, actions: Owner) {
  // React Flow measures wrapped cards with its existing ResizeObserver.
  // Font metrics are local to the viewer, so never save a resize on every observation.
  const [heights, setHeights] = useState<Map<string, number>>()
  const patchHeights = useMemo(() => createHeightPatcher(), [])
  const board = useMemo(
    () => patchHeights(source, heights),
    [patchHeights, source, heights],
  )

  const flow = useReactFlow<CanvasNode>()
  const t = useText()
  const [params, setParams] = useSearchParams()
  const history = useChanges(board)
  const { toggle, update } = useCardEdits(board.board!.id)
  const [tool, setTool] = useState<Tool>('select')
  const [snap, setSnap] = useState(true)
  const [shortcutsOpen, showShortcuts] = useState(false)
  const [ids, select] = useState<string[]>([])
  const [lines, chooseLines] = useState<string[]>([])
  const [moving, move] = useState<Record<string, Partial<Placement>>>({})
  const [editing, edit] = useState<string>()
  const [tabs, setTabs] = useState<TabSelection>({})
  const view = useMemo(() => visibleTabs(board, tabs), [board, tabs])
  const panels = useMemo(
    () => board.placements.filter((place) => place.tabs.length),
    [board.placements],
  )
  const members = useMemo(() => {
    const groups = new Map<string, string>()

    for (const place of view.placements) {
      if (!place.tabId) continue

      const current = groups.get(place.groupId)
      const id = 'panel-card-' + place.id

      groups.set(place.groupId, current ? current + ' ' + id : id)
    }

    return groups
  }, [view.placements])
  const active = useMemo(() => new Set(ids), [ids])
  const selected = useMemo(
    () => view.placements.filter((place) => active.has(place.id)),
    [active, view.placements],
  )
  const items = useMemo(
    () => new Map(board.items.map((item) => [item.id, item])),
    [board.items],
  )
  const places = useMemo(
    () => new Map(board.placements.map((place) => [place.id, place])),
    [board.placements],
  )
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
      .catch((error) => {
        move({})

        if (change.create?.length) {
          const failed = new Set(change.place?.map((place) => place.id))
          select((current) => current.filter((id) => !failed.has(id)))
          edit((id) => failed.has(id) ? undefined : id)
        }

        report(error)
      })
  }

  function fit() {
    if (params.has('frame')) {
      const next = new URLSearchParams(params)

      next.delete('frame')

      if (board.board!.content?.properties.start_frame_id) next.set('fit', 'all')

      setParams(next, { replace: true })
    }

    void flow.fitView({ ...boardFit(actions.legend), duration: 260 })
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

  function switchTab(panel: string, id: string) {
    setTabs((previous) => ({ ...previous, [panel]: id }))
    select((current) => current.filter((key) => places.get(key)?.groupId !== panel))
    chooseLines([])
    edit(undefined)
  }

  function moveToTab(parent: Placement, tabId: string) {
    const place = selected.map((child) => ({ ...child, tabId }))

    commit({ place }, () => switchTab(parent.id, tabId))
  }

  function groupAt(place: XYPosition & { width: number; height: number }) {
    const panel = panelAt(panels, place)

    if (panel) {
      return inPanel(
        place,
        panel,
        selectedTab(panel, tabs),
      )
    }

    const point = { x: place.x + place.width / 2, y: place.y + place.height / 2 }
    const group = view.placements.find((placement) => {
      const kind = items.get(placement.itemId)?.kind

      return (
        (kind === 'column' || kind === 'frame') && contains(placement, point)
      )
    })

    return { ...place, groupId: group?.id ?? '', tabId: '' }
  }

  const uploads = useUploads({
    board,
    tabs,
    groupAt,
    center,
    reveal,
    save: history.save,
    select,
  })

  function createCard(input: CardDraft, content: Fields = {}) {
    const { kind, point, collectionItemIds } = input
    const pos = point ?? vacantSpot(
      board,
      center(),
      kind,
      uploads.tiles,
    )
    const { card, place } = makeCard(
      kind,
      pos,
      content,
    )

    if (point && !['column', 'frame', 'tab_view'].includes(kind)) {
      Object.assign(place, groupAt(place))
    }

    const create = [{ ...card, collectionItemIds }]
    const tabs = kind === 'tab_view' ? initialTabs(t) : []

    commit({ create, place: [{ ...place, tabs }] })
    select([place.id])
    chooseLines([])
    edit(content.url ? undefined : place.id)

    if (!point) reveal(pos)
  }

  function add(kind: Kind, point?: XYPosition) {
    if (!editable) return

    setTool('select')

    if (kind === 'image' || kind === 'file') {
      edit(undefined)
      chooseLines([])
      uploads.add(point)
    } else {
      createCard({ kind, point })
    }
  }

  function collect() {
    if (!editable || !canCollect) return

    createCard({
      kind: 'collection',
      collectionItemIds: [...new Set(selected.map((place) => place.itemId))],
    })
  }

  function link(url: string, point?: XYPosition) {
    const parsed = webLink(url)

    if (!parsed) {
      warn(t('Enter a valid web link.', 'Введите корректную ссылку.'))

      return
    }

    createCard(
      { kind: 'bookmark', point },
      { url: parsed.href, title: parsed.hostname },
    )
  }

  function snapshot(parent: Placement) {
    const source = items.get(parent.itemId)

    if (!editable || !source?.version) return

    const point = vacantSpot(
      board,
      { x: parent.x + parent.width + 192, y: parent.y + parent.height / 2 },
      'derivative',
    )
    const { card, place } = makeCard(
      'derivative',
      point,
      {},
      '',
      { width: Math.max(parent.width, 272), height: parent.height + 30 },
    )
    const copy = {
      ...card,
      master: { id: source.id, version: source.version },
      content: {},
    }

    commit({ create: [copy], place: [place] })
    select([place.id])
    chooseLines([])
    edit(undefined)
    reveal(point)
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
        place: [place, ...selected.map((p) => ({ ...p, groupId: place.id, tabId: '' }))],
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

      if (!['frame', 'column', 'tab_view'].includes(kind ?? '')) {
        Object.assign(moved, groupAt(moved))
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

  function resize(next: Placement) {
    const panel = places.get(next.groupId)
    const place = [next]

    if (next.tabs.length) {
      for (const child of board.placements) {
        if (child.groupId !== next.id) continue

        place.push(inPanel(
          child,
          next,
          child.tabId,
        ))
      }
    } else if (panel?.tabs.length) {
      place[0] = inPanel(
        next,
        panel,
        next.tabId,
      )
    }

    commit({ place }, () => move({}))
  }

  const onNodesChange: OnNodesChange<CanvasNode> = (changes) => {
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
    let measured: Map<string, number> | undefined

    for (const change of changes) {
      if (change.type === 'position' && change.position) {
        if (uploads.tiles.some((tile) => tile.id === change.id)) {
          uploads.move(change.id, change.position)
          continue
        }

        patch[change.id] = { ...patch[change.id], ...change.position }

        if (change.dragging === false) {
          finished.push({ id: change.id, position: change.position })
        }
      } else if (change.type === 'dimensions' && change.dimensions) {
        const place = places.get(change.id)
        const { height } = change.dimensions

        if (place?.autoHeight && height > 0 && height !== heights?.get(change.id)) {
          measured ??= new Map()
          measured.set(change.id, Math.min(height, 50000))
        }

        if (change.resizing) {
          patch[change.id] = { ...patch[change.id], ...change.dimensions }
        }
      }
    }

    if (measured) {
      const updates = measured

      setHeights((previous) => {
        let changed = false

        for (const [id, height] of updates) {
          if (previous?.get(id) !== height) {
            changed = true
            break
          }
        }

        if (!changed) return previous

        const next = new Map(previous)

        for (const [id, height] of updates) next.set(id, height)

        return next
      })
    }

    for (const panel of panels) {
      const delta = patch[panel.id]

      if (delta?.x === undefined || delta.y === undefined || delta.width) continue

      for (const child of view.placements) {
        if (child.groupId !== panel.id || patch[child.id]) continue

        patch[child.id] = {
          x: child.x + delta.x - panel.x,
          y: child.y + delta.y - panel.y,
        }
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

  const handlers = useRef<{
    keydown: (event: KeyboardEvent) => void
    paste: (event: ClipboardEvent) => void
  } | null>(null)

  useLayoutEffect(() => {
    function blocked() {
      return document.querySelector(
        '[role=dialog], [role=menu], input:focus, textarea:focus, [contenteditable=true]:focus',
      )
    }

    handlers.current = {
      keydown(event: KeyboardEvent) {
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
          select(view.placements.map((place) => place.id))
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

        if (key === 'f2' && selected.length === 1) {
          const item = items.get(selected[0].itemId)

          if (item && (displayOf(item) || inlineField(item.kind))) {
            event.preventDefault()

            if (displayOf(item)) actions.inspect(item.id)
            else edit(selected[0].id)
          }
        }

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
        if (key === '1') fit()

        const kind = shortcutKind(key)

        if (kind) add(kind)
      },
      paste(event: ClipboardEvent) {
        if (blocked() || !editable || !event.clipboardData) return

        const files = Array.from(event.clipboardData.files)
        const text = event.clipboardData.getData('text/plain')

        if (files.length) {
          uploads.upload(files)
        } else if (/^https?:\/\/\S+$/.test(text)) {
          link(text)
        } else if (text.trim()) {
          const { card, place } = makeCard(
            'note',
            vacantSpot(board, center(), 'note'),
            { text },
          )
          commit({ create: [card], place: [place] })
        }
      },
    }
  })

  useLayoutEffect(() => {
    const onKeydown = (event: KeyboardEvent) => handlers.current?.keydown(event)
    const onPaste = (event: ClipboardEvent) => handlers.current?.paste(event)

    window.addEventListener('keydown', onKeydown)
    window.addEventListener('paste', onPaste)

    return () => {
      window.removeEventListener('keydown', onKeydown)
      window.removeEventListener('paste', onPaste)
    }
  }, [])

  return {
    items,
    active,
    editing,
    edit,
    canCollect,
    collect,
    update,
    view,
    heights,
    tabs,
    members,
    places,
    groupAt,
    switchTab,
    moveToTab,
    tool,
    fit,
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
    snapshot,
    group,
    snap,
    setSnap,
    link,
    uploads: uploads.nodes,
    upload: uploads.upload,
    resize,
    align: () =>
      commit({ place: selected.map((p) => ({ ...p, x: bounds(selected).x })) }),
    layout: () =>
      void arrange(selected, board.connections)
        .then((place) => commit({ place }))
        .catch(report),
  }
}
