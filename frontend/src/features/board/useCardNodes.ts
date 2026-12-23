import { useCallback, useLayoutEffect, useMemo, useRef } from 'react'
import type { Item, Placement } from '@/gen/mind/v1/board_pb'
import { cardHandles, type CardNode } from './Card'
import { coverGeometry, displayOf, type AutoPort, type Port } from './blocks'
import { selectedTab } from './tabView'
import { defaultLayer, inlineField } from './model'
import type { useCanvas } from './useCanvas'

type Canvas = ReturnType<typeof useCanvas>
type Actions = { canvas: Canvas; open: (item: Item) => void }

type View = {
  place: Placement
  item: Item
  editable: boolean
  selected: boolean
  editing?: CardNode['data']['editing']
  ports?: Port[]
  autoPorts?: AutoPort[]
  measured?: boolean
  maxHeight?: number
  currentTab?: string
  members?: string
  highlight?: string
  share?: string
  delta?: Partial<Placement>
}

// React Flow skips unchanged nodes by reference. Cache per placement, not
// per item, since one item can appear in several places on the same board.
function nodeFactory(current: () => Actions) {
  const saved = new WeakMap<Placement, CardNode>()

  return (view: View): CardNode => {
    const { place, item, editable, share, editing, highlight, selected } = view
    const { x, y, width, height } = view.delta
      ? { ...place, ...view.delta }
      : place
    const previous = saved.get(place)
    const prior = previous?.data
    const sameData =
      prior?.item === item &&
      prior.editable === editable &&
      prior.share === share &&
      prior.editing === editing &&
      prior.highlight === highlight &&
      prior.ports === view.ports &&
      prior.autoPorts === view.autoPorts &&
      prior.maxHeight === view.maxHeight &&
      prior.currentTab === view.currentTab &&
      prior.members === view.members
    const measured = !place.autoHeight || view.measured
    const sameSize = previous?.width === width &&
      previous.measured?.height === (measured ? height : undefined)

    if (
      previous &&
      sameData &&
      sameSize &&
      previous.selected === selected &&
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
      position: { x, y },
      width,
      height: place.autoHeight ? undefined : height,
      // Wait for the browser to measure auto-height nodes before the initial fit.
      measured: measured ? { width, height } : { width },
      handles: reuseHandles
        ? previous.handles
        : cardHandles(
            width,
            height,
            cover?.ports ?? view.ports,
            view.autoPorts,
          ),
      // Imported placements can omit their layer. A frame should never win
      // hit testing over its contents just because its UUID sorts last.
      zIndex: place.layer || defaultLayer(item.kind),
      ariaLabel: item.content?.title || item.kind,
      selected,
      data: sameData && prior.cover === cover
        ? prior
        : {
            item,
            place,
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
            setTabs: (tabs) => current().canvas.commit({ place: [{ ...place, tabs }] }),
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
  editable,
  share,
}: Actions & {
  placements: Placement[]
  highlights: Map<string, string>
  ports: Map<string, Port[]>
  autoPorts: Map<string, AutoPort[]>
  editable: boolean
  share?: string
}) {
  const current = useCurrentActions({ canvas, open })
  const node = useMemo(() => nodeFactory(current), [current])
  const { items, active, moving, editing, members, tabs, heights, places } = canvas

  return useMemo(() => {
    const nodes: CardNode[] = []

    for (const place of placements) {
      const item = items.get(place.itemId)

      if (!item) continue

      const panel = place.tabId && places.get(place.groupId)

      nodes.push(
        node({
          place,
          item,
          editable,
          share,
          selected: active.has(place.id),
          editing:
            editable && editing === place.id
              ? inlineField(item.kind)
              : undefined,
          highlight: highlights.get(place.id),
          ports: ports.get(place.id),
          autoPorts: autoPorts.get(place.id),
          currentTab: place.tabs.length ? selectedTab(place, tabs) : undefined,
          members: members.get(place.id),
          measured: heights?.has(place.id),
          maxHeight: place.autoHeight && panel
            ? Math.max(24, panel.y + panel.height - place.y - 8)
            : undefined,
          delta: moving[place.id],
        }),
      )
    }

    return nodes
  }, [
    placements,
    items,
    active,
    editing,
    editable,
    moving,
    highlights,
    ports,
    autoPorts,
    members,
    tabs,
    heights,
    places,
    share,
    node,
  ])
}
