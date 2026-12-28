import { useCallback, useLayoutEffect, useMemo, useRef } from 'react'
import type { Item, Placement } from '@/gen/mind/v1/board_pb'
import { cardHandles, type CardNode } from './Card'
import { intersectsRect, type WorldRect } from './CanvasDots'
import { coverGeometry, displayOf, type AutoPort, type Port } from './blocks'
import { selectedTab } from './tabView'
import { defaultLayer, inlineField } from './model'
import type { useCanvas } from './useCanvas'

type Canvas = ReturnType<typeof useCanvas>
type Actions = { canvas: Canvas; open: (item: Item) => void }

type View = {
  place: Placement
  preview?: Uint8Array
  item: Item
  editable: boolean
  selected: boolean
  editing?: CardNode['data']['editing']
  ports?: Port[]
  autoPorts?: AutoPort[]
  maxHeight?: number
  currentTab?: string
  members?: string
  highlight?: string
  share?: string
  motion?: string
  projected: boolean
  zIndex: number
  hidden?: boolean
  delta?: Partial<Placement>
}

// React Flow skips unchanged nodes by reference. Cache per placement, not
// per item, since one item can appear in several places on the same board.
function nodeFactory(current: () => Actions) {
  const saved = new WeakMap<Placement, CardNode>()

  return (view: View): CardNode => {
    const {
      place,
      item,
      editable,
      share,
      editing,
      highlight,
      selected,
      hidden = false,
    } = view
    const { x, y, width, height } = view.delta
      ? { ...place, ...view.delta }
      : place
    const previous = saved.get(place)
    const prior = previous?.data
    const sameData =
      prior?.item === item &&
      prior.preview === view.preview &&
      prior.editable === editable &&
      prior.projected === view.projected &&
      prior.share === share &&
      prior.editing === editing &&
      prior.highlight === highlight &&
      prior.ports === view.ports &&
      prior.autoPorts === view.autoPorts &&
      prior.maxHeight === view.maxHeight &&
      prior.currentTab === view.currentTab &&
      prior.members === view.members
    const sameSize =
      previous?.width === width && previous.measured?.height === height
    const state =
      editing && place.autoHeight
        ? 'is-editing is-auto-height'
        : editing
          ? 'is-editing'
          : place.autoHeight
            ? 'is-auto-height'
            : undefined

    const className = view.motion
      ? [state, 'collection-member', view.motion].filter(Boolean).join(' ')
      : state

    if (
      previous &&
      sameData &&
      sameSize &&
      previous.className === className &&
      previous.zIndex === view.zIndex &&
      previous.selected === selected &&
      Boolean(previous.hidden) === hidden &&
      previous.position.x === x &&
      previous.position.y === y
    ) {
      return previous
    }

    const reuseHandles =
      sameSize &&
      prior?.item === item &&
      prior.ports === view.ports &&
      prior.autoPorts === view.autoPorts
    const cover = reuseHandles
      ? prior.cover
      : displayOf(item) === 'cover'
        ? coverGeometry(
            width,
            height,
            view.ports,
          )
        : undefined

    const node: CardNode = {
      id: place.id,
      type: 'card',
      draggable: view.projected && !place.collectionLayout ? false : undefined,
      className,
      position: { x, y },
      width,
      height: place.autoHeight ? undefined : height,
      // Provide initial bounds so viewport culling and fitView work immediately
      // while ResizeObserver refines auto-height cards once they enter view.
      measured: { width, height },
      handles: reuseHandles
        ? previous.handles
        : cardHandles(
            width,
            height,
            cover?.ports ?? view.ports,
            view.autoPorts,
          ),
      zIndex: view.zIndex,
      ariaLabel: item.content?.title || item.kind,
      selected,
      hidden,
      data: sameData && prior.cover === cover
        ? prior
        : {
            item,
            place,
            preview: view.preview,
            projected: view.projected,
            arrange: mode => void current().canvas.arrangeCollection(place, mode),
            editable,
            share,
            editing,
            highlight,
            ports: view.ports,
            autoPorts: view.autoPorts,
            cover,
            maxHeight: view.maxHeight,
            currentTab: view.currentTab,
            members: view.members,
            switchTab: (id) => current().canvas.switchTab(place.id, id),
            setTabs: (tabs) => {
              const { canvas } = current()
              const original = canvas.places.get(place.id)

              if (original) canvas.commit({ place: [{ ...original, tabs }] })
            },
            inspect() {
              if (!item.version) return

              const { canvas, open } = current()

              if (
                editable &&
                !displayOf(item) &&
                inlineField(item.kind) &&
                !['board', 'document', 'collection', 'list', 'columns'].includes(
                  item.kind,
                )
              ) {
                canvas.edit(place.id)
              } else {
                open(item)
              }
            },
            update: (edit) => current().canvas.update(edit),
            finish: () => current().canvas.edit(undefined),
            resize: (next) => current().canvas.resize(next),
            branch: (parent) => current().canvas.branch(parent),
            toggle: (entry, index) => current().canvas.toggle(entry, index),
          },
    }

    saved.set(place, node)

    return node
  }
}

function useCurrentActions(actions: Actions) {
  const latest = useRef(actions)

  useLayoutEffect(() => {
    latest.current = actions
  })

  return useCallback(() => latest.current, [])
}

export function useCardNodes({
  canvas,
  open,
  placements,
  highlights,
  ports,
  autoPorts,
  visibleRegion,
  editable,
  share,
}: Actions & {
  placements: Placement[]
  highlights: Map<string, string>
  ports: Map<string, Port[]>
  autoPorts: Map<string, AutoPort[]>
  visibleRegion?: WorldRect
  editable: boolean
  share?: string
}) {
  const current = useCurrentActions({ canvas, open })
  const node = useMemo(() => nodeFactory(current), [current])
  const { items, active, moving, tracking, editing, members, tabs, places } = canvas

  return useMemo(() => {
    const nodes: CardNode[] = []

    for (const place of placements) {
      const item = items.get(place.itemId)

      if (!item) continue

      const panel = place.tabId && places.get(place.groupId)
      const delta = moving[place.id]
      const x = delta?.x ?? place.x
      const y = delta?.y ?? place.y
      const width = delta?.width ?? place.width
      const height = delta?.height ?? place.height
      const isEditing = editable && editing === place.id
      const parent = places.get(place.groupId)
      const managed = parent?.collectionLayout
      const outer = parent && places.get(parent.groupId)
      const layer = place.layer || defaultLayer(item.kind)
      // Keep the grip below its members, including frames with a negative layer.
      let zIndex = layer

      if (place.collectionLayout) {
        zIndex = parent ? 0 : -2
      } else if (managed) {
        zIndex = Math.max(layer, outer ? 1 : -1)
      } else if (outer?.collectionLayout) {
        zIndex = Math.max(layer, outer.groupId ? 2 : 0)
      }

      const motion = !managed ? undefined
        : tracking[place.groupId] ? 'following-group'
        : tracking[place.id] ? 'following-pointer'
        : delta ? 'making-room'
        : 'at-rest'

      const hidden = Boolean(
        visibleRegion &&
          !isEditing &&
          !delta &&
          !intersectsRect(x, y, width, height, visibleRegion),
      )

      nodes.push(
        node({
          place,
          item,
          editable,
          share,
          motion,
          zIndex,
          projected: canvas.projected.has(place.id),
          preview: canvas.view.previews[item.assetId],
          selected: active.has(place.id),
          hidden,
          editing: isEditing ? inlineField(item.kind) : undefined,
          highlight: highlights.get(place.id),
          ports: ports.get(place.id),
          autoPorts: autoPorts.get(place.id),
          currentTab: place.tabs.length ? selectedTab(place, tabs) : undefined,
          members: members.get(place.id),
          maxHeight: place.autoHeight && panel
            ? Math.max(24, panel.y + panel.height - place.y - 8)
            : undefined,
          delta,
        }),
      )
    }

    return nodes
  }, [
    placements,
    canvas.view.previews,
    canvas.projected,
    items,
    active,
    editing,
    editable,
    moving,
    tracking,
    highlights,
    ports,
    autoPorts,
    visibleRegion,
    members,
    tabs,
    places,
    share,
    node,
  ])
}
