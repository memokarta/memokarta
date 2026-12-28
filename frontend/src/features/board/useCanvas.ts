import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router'
import {
  useReactFlow,
  type OnNodesChange,
  type XYPosition,
} from '@xyflow/react'
import type { Board, Placement } from '@/gen/mind/v1/board_pb'
import { reflow } from './collection/reflow'
import { planViews } from './collection/views'
import { filterItems } from './collection/filters'
import {
  filterGroups,
  movedGroupContents,
  type Filter,
  type Layout,
} from './collection/group'
import { boardApi, renderBoardPng } from '@/lib/api'
import { useText } from '@/lib/locale'
import { notify, warn, report } from '@/lib/notice'
import {
  boardFit,
  bounds,
  contains,
  defaultTool,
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
  activeTheme,
  alignPlacements,
  connectedPlacementIds,
  distributePlacements,
  duplicateSelection,
  formatSelectionIds,
  formatSelectionMarkdown,
  isColorable,
  isContainerKind,
  pngFilename,
  reorderLayer,
  selectedItemIds,
  supportsAutoHeight,
  withMovedChildren,
  type AlignMode,
  type DistributeAxis,
} from './selection'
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

    const resized = new Set<string>()
    let changed = false
    const placements = source.placements.map((place) => {
      const height = place.autoHeight ? heights.get(place.id) : undefined

      if (!height || height === place.height) return place

      changed = true

      if (place.groupId) resized.add(place.groupId)

      const cached = cache.get(place)

      if (cached && cached.height === height) return cached.place

      const next = { ...place, height }

      cache.set(place, { height, place: next })

      return next
    })

    if (!changed) return source
    if (!resized.size) return { ...source, placements }

    const layout = new Map<string, Placement>()

    for (const group of placements) {
      if (!group.collectionLayout || !resized.has(group.id)) continue

      const packed = reflow(
        group,
        placements.filter((p) => p.groupId === group.id),
        new Map(),
      )

      for (const p of packed) layout.set(p.id, p)
    }

    if (!layout.size) return { ...source, placements }

    for (const child of movedGroupContents(source, layout.values())) {
      layout.set(child.id, child)
    }

    return {
      ...source,
      placements: placements.map((p) => layout.get(p.id) ?? p),
    }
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
  const [tool, setTool] = useState<Tool>(defaultTool)
  const [snap, setSnap] = useState(true)
  const [shortcutsOpen, showShortcuts] = useState(false)
  const [ids, select] = useState<string[]>([])
  const [lines, chooseLines] = useState<string[]>([])
  const [moving, move] = useState<Record<string, Partial<Placement>>>({})
  const [landing, setLanding] = useState<Record<string, Placement>>()
  const [editing, edit] = useState<string>()
  const [tabs, setTabs] = useState<TabSelection>({})
  const [exporting, setExporting] = useState(false)
  const collectionDrops = useRef(new Map<string, (files: FileList) => void>())
  const [filters, setFilters] = useState<Filter[]>([])
  const view = useMemo(
    () => filterGroups(visibleTabs(board, tabs), filters),
    [board, tabs, filters],
  )
  const panels = useMemo(
    () => view.placements.filter((place) => place.tabs.length),
    [view.placements],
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
  const items = useMemo(
    () => new Map(board.items.map((item) => [item.id, item])),
    [board.items],
  )
  const places = useMemo(
    () => new Map(board.placements.map((place) => [place.id, place])),
    [board.placements],
  )
  const selected = useMemo(
    () => view.placements
      .filter((place) => active.has(place.id))
      .map((place) => places.get(place.id)!),
    [active, view.placements, places],
  )
  const projected = useMemo(() => {
    const changed = new Map<string, Placement>()

    if (filters.length) {
      for (const place of view.placements) {
        if (place !== places.get(place.id)) changed.set(place.id, place)
      }
    }

    return changed
  }, [places, view, filters])
  const editable = board.canEdit
  const canCollect =
    selected.length > 0 &&
    selected.length <= 100 &&
    selected.every((p) => items.get(p.itemId)?.kind !== 'collection')
  const visibleIds = useMemo(
    () => new Set(view.placements.map((place) => place.id)),
    [view.placements],
  )
  const connected = useMemo(
    () =>
      selected.length > 0
        ? connectedPlacementIds(
            selected.map((place) => place.id),
            view.connections,
            visibleIds,
          )
        : [],
    [selected, view.connections, visibleIds],
  )
  const hasConnected = connected.length > selected.length

  function commit(change: Change, done?: () => void) {
    if (!editable) return

    history
      .save(change)
      .then(done)
      .catch((error) => {
        move({})
        setLanding(undefined)

        if (change.create?.length) {
          const failed = new Set(change.place?.map((place) => place.id))
          select((current) => current.filter((id) => !failed.has(id)))
          edit((id) => failed.has(id) ? undefined : id)
        }

        report(error)
      })
  }

  function fitGroup(group: Placement, updated = false) {
    const place = updated
      ? group
      : view.placements.find(p => p.id === group.id) ?? group

    void flow.fitBounds(place, {
      padding: { ...boardFit(actions.legend).padding, top: 136 },
      duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 210,
    })
  }

  async function arrangeCollection(
    group: Placement,
    mode: Layout,
    inserted?: Placement,
  ) {
    if (!editable || group.tabId) return

    try {
      const result = await boardApi.getCollection({ id: group.itemId })
      const child = inserted && items.get(inserted.itemId)
      const add = child && !result.items.some((entry) => entry.id === child.id)
      const source = inserted ? {
        ...board,
        placements: board.placements.map(p => p.id === inserted.id
          ? { ...inserted, groupId: group.id }
          : p),
      } : board

      const groups = inserted
        ? source.placements.filter(p => p.itemId === group.itemId && p.collectionLayout)
        : [{ ...group, collectionLayout: mode }]

      const change = await planViews(
        source,
        groups,
        add ? [child, ...result.items] : result.items,
        t,
        group.id,
      )

      await history.save({
        ...change,
        pick: add ? { collectionId: group.itemId, itemId: child.id } : undefined,
      })
      move({})
      select([])
      chooseLines([])

      if (!inserted) fitGroup(change.place[0], true)
    } catch (error) {
      move({})
      report(error)
    }
  }

  function fit() {
    if (params.has('frame') || params.has('view')) {
      const next = new URLSearchParams(params)

      next.delete('frame')
      next.delete('view')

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

  function dropTargets(point: XYPosition) {
    const panel = panelAt(panels, { ...point, width: 0, height: 0 })

    if (panel) return { group: panel }

    const collection = view.placements.find(
      (p) => p.collectionLayout && contains(p, point),
    )
    let group: Placement | undefined

    for (const place of view.placements) {
      const kind = items.get(place.itemId)?.kind

      if (kind !== 'frame' && kind !== 'column') continue
      if (!contains(place, point)) continue
      if (collection && place.groupId === collection.id) return { group: place }

      group ??= place
    }

    return { group, collection }
  }

  function groupAt(
    place: XYPosition & { width: number; height: number },
    temporary = false,
  ) {
    const { group: shown } = dropTargets({
      x: place.x + place.width / 2,
      y: place.y + place.height / 2,
    })

    if (!shown) return { ...place, groupId: '', tabId: '' }

    const parent = temporary ? shown : places.get(shown.id)!
    const positioned = {
      ...place,
      x: place.x + parent.x - shown.x,
      y: place.y + parent.y - shown.y,
    }

    if (!parent.tabs.length) {
      return { ...positioned, groupId: parent.id, tabId: '' }
    }

    return inPanel(
      positioned,
      parent,
      selectedTab(parent, tabs),
    )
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

    const views = new Set(
      selected.filter(p => p.collectionView).map(p => p.id),
    )
    const remove = board.placements
      .filter(p => (active.has(p.id) && visibleIds.has(p.id)) || views.has(p.groupId))
      .map(p => p.id)
    const disconnect = view.connections
      .filter(edge => lines.includes(edge.id))
      .map(edge => edge.id)

    if (!remove.length && !disconnect.length) return

    commit({ remove, disconnect }, () => {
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

  function detach() {
    if (!editable || !selected.length) return

    const grouped = selected.filter((place) => place.groupId)

    if (grouped.length) {
      commit({
        place: grouped.map((place) => ({ ...place, groupId: '', tabId: '' })),
      })

      return
    }

    if (
      selected.length === 1 &&
      ['frame', 'column'].includes(items.get(selected[0].itemId)?.kind ?? '')
    ) {
      const frame = selected[0]
      const children = board.placements.filter(
        (place) => place.groupId === frame.id,
      )

      if (!children.length) return

      commit(
        {
          remove: [frame.id],
          place: children.map((child) => ({ ...child, groupId: '', tabId: '' })),
        },
        () => select(children.map((child) => child.id)),
      )
    }
  }

  function duplicate() {
    if (!editable || !selected.length) return

    const next = duplicateSelection(selected, board, items, tabs, groupAt)

    if (!next) return

    commit(next.change, () => {
      select(next.selectIds)
      chooseLines([])
      edit(undefined)
    })
  }

  function recolor(color: string) {
    if (!editable || !selected.length) return

    const seen = new Set<string>()

    for (const place of selected) {
      if (seen.has(place.itemId)) continue

      seen.add(place.itemId)
      const item = items.get(place.itemId)

      if (!isColorable(item) || !item?.content) continue
      if (item.content.color === color) continue

      update({
        id: item.id,
        field: 'color',
        before: item.content.color,
        after: color,
      })
    }
  }

  function layoutRoots() {
    return selected.filter((place) => {
      let parent = places.get(place.groupId)

      while (parent) {
        if (active.has(parent.id)) return false

        parent = places.get(parent.groupId)
      }

      return true
    })
  }

  async function autoLayout() {
    const roots = layoutRoots()

    if (!editable || roots.length < 2) return

    const moved = await arrange(roots, board.connections)
    const place = withMovedChildren(
      moved,
      board.placements,
      items,
    )

    if (place.length) commit({ place })
  }

  function align(mode: AlignMode = 'left') {
    if (!editable || selected.length < 2) return

    const place = alignPlacements(
      layoutRoots(),
      board.placements,
      items,
      mode,
    )

    if (place.length) commit({ place })
  }

  function distribute(axis: DistributeAxis) {
    if (!editable || selected.length < 3) return

    const place = distributePlacements(
      layoutRoots(),
      board.placements,
      items,
      axis,
    )

    if (place.length) commit({ place })
  }

  function order(direction: 'front' | 'back') {
    if (!editable || !selected.length) return

    const place = reorderLayer(
      selected,
      board.placements.filter((p) => visibleIds.has(p.id)),
      items,
      direction,
    )

    if (place.length) commit({ place })
  }

  function toggleAutoHeight() {
    if (!editable || !selected.length) return

    const targets = selected.filter((place) =>
      supportsAutoHeight(items.get(place.itemId)),
    )

    if (!targets.length) return

    const next = !targets.every((place) => place.autoHeight)

    commit({
      place: targets.map((place) => ({ ...place, autoHeight: next })),
    })
  }

  function selectConnected() {
    if (!hasConnected) return

    select(connected)
    chooseLines([])
  }

  async function copyIds() {
    if (!selected.length) return

    const idsText = formatSelectionIds(selected)
    const count = selectedItemIds(selected).length

    try {
      await navigator.clipboard.writeText(idsText)
      notify(
        count === 1
          ? t('ID copied', 'ID скопирован')
          : t(`${count} IDs copied`, `Скопировано ID: ${count}`),
      )
    } catch {
      warn(
        t(
          'Could not copy to clipboard.',
          'Не удалось скопировать в буфер обмена.',
        ),
      )
    }
  }

  async function copyMarkdown() {
    if (!selected.length) return

    const markdown = formatSelectionMarkdown(selected, items, t)

    if (!markdown) return

    try {
      await navigator.clipboard.writeText(markdown)
      notify(t('Copied as Markdown', 'Скопировано как Markdown'))
    } catch {
      warn(
        t(
          'Could not copy to clipboard.',
          'Не удалось скопировать в буфер обмена.',
        ),
      )
    }
  }

  function renderSelectedPng() {
    const tabSelections: Record<string, string> = {}

    for (const panel of panels) {
      const current = tabs[panel.id]

      if (current) tabSelections[panel.id] = current
    }

    const collectionMembers: Record<string, string[]> = {}

    for (const { group } of filters) {
      collectionMembers[group] = view.placements
        .filter((p) => p.groupId === group)
        .map((p) => p.id)
    }

    return renderBoardPng(board.board!.id, {
      collectionMembers,
      placements: selected.map((place) => place.id),
      tabSelections,
      theme: activeTheme(),
    })
  }

  async function copyPng() {
    if (!selected.length || exporting) return
    if (selected.some((place) => !items.get(place.itemId)?.version)) return

    if (
      typeof ClipboardItem === 'undefined' ||
      !navigator.clipboard?.write
    ) {
      warn(
        t(
          'Image clipboard is unavailable in this browser. Use Save as PNG instead.',
          'Копирование изображений недоступно в этом браузере. Используйте «Сохранить как PNG».',
        ),
      )

      return
    }

    setExporting(true)
    let renderError: unknown

    try {
      const blob = renderSelectedPng().catch((error) => {
        renderError = error
        throw error
      })

      await navigator.clipboard.write([
        new ClipboardItem({ 'image/png': blob }),
      ])
      notify(t('PNG copied', 'PNG скопирован'))
    } catch {
      if (renderError) {
        report(renderError)
      } else {
        warn(
          t(
            'Could not copy PNG. Try Save as PNG instead.',
            'Не удалось скопировать PNG. Попробуйте «Сохранить как PNG».',
          ),
        )
      }
    } finally {
      setExporting(false)
    }
  }

  async function savePng() {
    if (!selected.length || exporting) return
    if (selected.some((place) => !items.get(place.itemId)?.version)) return

    setExporting(true)

    try {
      const blob = await renderSelectedPng()
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')

      link.href = url
      link.download = pngFilename(board, selected, items, t)
      document.body.append(link)
      link.click()
      link.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      notify(t('PNG saved', 'PNG сохранён'))
    } catch (error) {
      report(error)
    } finally {
      setExporting(false)
    }
  }

  const canDetach =
    editable &&
    (selected.some((place) => Boolean(place.groupId)) ||
      (selected.length === 1 &&
        ['frame', 'column'].includes(items.get(selected[0].itemId)?.kind ?? '') &&
        board.placements.some((place) => place.groupId === selected[0].id)))
  const detachesFrame =
    canDetach &&
    !selected.some((place) => Boolean(place.groupId)) &&
    selected.length === 1 &&
    isContainerKind(items.get(selected[0].itemId)?.kind)

  function repack(updates: Map<string, Placement>) {
    const groups = new Set<string>()

    for (const id of updates.keys()) {
      const parent = places.get(id)?.groupId

      if (parent && !updates.has(parent) && places.get(parent)?.collectionLayout) {
        groups.add(parent)
      }
    }

    for (const id of groups) {
      const members = board.placements.filter(p => p.groupId === id)
      const packed = reflow(
        places.get(id)!,
        members,
        updates,
      )

      const contents = movedGroupContents(
        board,
        packed,
        updates,
      )

      for (const card of contents) {
        updates.set(card.id, card)
      }

      for (const p of packed) {
        const previous = places.get(p.id)!

        if (previous.x !== p.x || previous.y !== p.y
          || previous.width !== p.width || previous.height !== p.height) {
          updates.set(p.id, p)
        } else {
          updates.delete(p.id)
        }
      }
    }
  }

  function moveFinished(nodes: Pick<CardNode, 'id' | 'position'>[]) {
    if (!editable || !nodes.length) return

    const updates = new Map<string, Placement>()
    const dragged = new Set(nodes.map((node) => node.id))

    for (const node of nodes) {
      const original = places.get(node.id)

      if (!original || dragged.has(original.groupId)) continue

      const shown = projected.get(node.id) ?? original

      if (shown !== original && !original.collectionLayout) continue

      const x = original.x + (node.position.x - shown.x)
      const y = original.y + (node.position.y - shown.y)
      const moved = { ...original, x, y }
      const item = items.get(original.itemId)
      const kind = item?.kind
      const center = { x: x + moved.width / 2, y: y + moved.height / 2 }
      const { collection: target } = dropTargets(center)
      const canGroup = !isContainerKind(kind) && !original.collectionLayout

      if (
        target && nodes.length === 1 && !original.groupId && canGroup
        && kind !== 'collection'
        && item && filterItems([item], target.collectionView).length > 0
        && !board.placements.some(p => p.groupId === target.id && p.itemId === original.itemId)
      ) {
        const parent = places.get(target.id)!

        void arrangeCollection(
          parent,
          parent.collectionLayout as Layout,
          original,
        )

        return
      }

      const parent = places.get(original.groupId)

      if (canGroup && target?.id !== original.groupId) {
        Object.assign(moved, groupAt(moved))
      } else if (
        parent &&
        (parent.collectionLayout || original.collectionLayout) &&
        !contains(parent, center)
      ) {
        moved.groupId = ''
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

    repack(updates)
    move({})

    if (!updates.size) return

    // Keep the drop target through the render before the mutation cache
    // publishes the optimistic board. Never animate back to the old slot.
    const target = Object.fromEntries(updates)

    for (const [id, shown] of projected) {
      const moved = updates.get(id)

      if (!moved) continue

      const original = places.get(id)!

      target[id] = {
        ...shown,
        x: shown.x + moved.x - original.x,
        y: shown.y + moved.y - original.y,
      }
    }

    setLanding(target)
    commit({ place: [...updates.values()] }, () => {
      setLanding(current => current === target ? undefined : current)
    })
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

    for (const panel of view.placements) {
      if (!panel.tabs.length && !panel.collectionLayout) continue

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

  // Show the insertion gap during the drag. Only the dragged nodes follow
  // the pointer, and the final board edit includes every displaced neighbor.
  const preview = new Map<string, Placement>()
  const slots: Placement[] = []

  for (const [id, delta] of Object.entries(moving)) {
    const place = places.get(id)

    if (
      !place || !places.get(place.groupId)?.collectionLayout
      || delta.x === undefined || delta.y === undefined
      || moving[place.groupId] || filters.some(f => f.group === place.groupId)
    ) continue

    const parent = places.get(place.groupId)!
    const inside = contains(parent, {
      x: delta.x + place.width / 2,
      y: delta.y + place.height / 2,
    })

    preview.set(id, { ...place, ...delta, groupId: inside ? parent.id : '' })
  }

  let positions = landing ? { ...landing, ...moving } : moving

  if (preview.size) {
    const tracking = [...preview.values()].filter(p => p.groupId)
    positions = { ...positions }
    repack(preview)

    for (const card of tracking) {
      slots.push(preview.get(card.id) ?? places.get(card.id)!)
    }

    for (const [id, place] of preview) {
      if (!moving[id] && !place.collectionLayout) positions[id] = place
    }
  }

  const handlers = useRef<{
    keydown: (event: KeyboardEvent) => void
    paste: (event: ClipboardEvent) => void
  } | null>(null)

  useLayoutEffect(() => {
    function blocked() {
      return document.querySelector(
        '[role=dialog]:not([data-state=closed]), [role=menu]:not([data-state=closed]), input:focus, textarea:focus, [contenteditable=true]:focus',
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

        if (modifier && event.shiftKey && key === 'c' && selected.length > 0) {
          event.preventDefault()
          void copyPng()
          return
        }

        if (!editable) return

        if (modifier && key === 'd' && selected.length > 0) {
          event.preventDefault()
          duplicate()
          return
        }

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
          setTool(defaultTool())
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
    arrangeCollection,
    projected,
    collectionDrops,
    dropTargets,
    fitGroup,
    setFilters,
    items,
    active,
    editing,
    edit,
    canCollect,
    collect,
    update,
    board,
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
    moving: positions,
    tracking: moving,
    slots,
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
    detach,
    canDetach,
    detachesFrame,
    duplicate,
    recolor,
    align,
    distribute,
    order,
    toggleAutoHeight,
    selectConnected,
    hasConnected,
    copyIds,
    copyMarkdown,
    copyPng,
    savePng,
    exporting,
    snap,
    setSnap,
    link,
    uploads: uploads.nodes,
    upload: uploads.upload,
    resize,
    layout: () => void autoLayout().catch(report),
  }
}
