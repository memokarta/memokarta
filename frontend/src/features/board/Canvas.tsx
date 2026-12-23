import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router'
import {
  ReactFlow,
  ReactFlowProvider,
  SelectionMode,
  ViewportPortal,
  useReactFlow,
  type Connection as FlowConnection,
  type OnEdgesChange,
  type OnNodesChange,
  type Viewport,
} from '@xyflow/react'
import {
  AlignStartVertical,
  Archive,
  CopyPlus,
  ChevronRight,
  ExternalLink,
  Frame,
  FoldVertical,
  Maximize2,
  MousePointer2,
  Network,
  PencilLine,
  SlidersHorizontal,
  Table2,
  Trash2,
} from 'lucide-react'
import type { Board, Connection, Item } from '@/gen/mind/v1/board_pb'
import { IconButton, Modal } from '@/components/kit'
import { Button } from '@/components/ui/button'
import { cache } from '@/lib/api'
import { useText } from '@/lib/locale'
import { usePresence } from '@/lib/live'
import { Card } from './Card'
import { BoardEdge, EdgeMarkers, useActiveNode, type CanvasEdge } from './BoardEdge'
import { CanvasDots, intersectsRect, useVisibleRegion, type WorldRect } from './CanvasDots'
import { frameFit } from './BoardLegend'
import { ItemLocationProvider } from './itemLocation'
import { MoveToTab } from './TabView'
import { ViewNavigation } from './NavigationBlocks'
import {
  displayOf,
  connectionAutoPorts,
  connectionPorts,
  type AutoPort,
  type Port,
} from './blocks'
import { boardFit, bounds, defaultLayer, inlineField } from './model'
import { useCardNodes } from './useCardNodes'
import { useCanvas, type CanvasNode } from './useCanvas'
import { UploadTile } from './UploadTile'
import { Toolbar, Zoom } from './Toolbar'
import { Sketch } from './Sketch'
import '@xyflow/react/dist/style.css'
import './canvas.css'
import './cards.css'
import './blocks.css'
import './fields.css'
import './legend.css'

const nodeTypes = { card: Card, upload: UploadTile }
const edgeTypes = { board: BoardEdge }
const panButtons = [1, 2]
const snapGrid: [number, number] = [12, 12]
const multiSelectionKeyCode = ['Shift', 'Meta', 'Control']
const proOptions = { hideAttribution: true }
const peerColors = ['#3155f5', '#c43950', '#457023', '#b83778']
function createPortCache() {
  let previous = new Map<string, Port[]>()

  return (next: Map<string, Port[]>) => {
    previous = sharePorts(previous, next)

    return previous
  }
}

function createAutoPortCache() {
  let previous = new Map<string, AutoPort[]>()

  return (next: Map<string, AutoPort[]>) => {
    previous = shareAutoPorts(previous, next)

    return previous
  }
}

const middleDragThreshold = 4
const CULL_THRESHOLD = 40

function createEdgeCache() {
  let previous = new Map<string, CanvasEdge>()

  return (
    connections: Connection[],
    lines: string[],
    ports: Map<string, Port[]>,
    autoRoutes: ReturnType<typeof connectionAutoPorts>,
    places: Map<string, { x: number; y: number; width: number; height: number }>,
    visibleRegion?: WorldRect,
  ) => {
    const selectedLines = new Set(lines)
    const nextMap = new Map<string, CanvasEdge>()

    const result = connections.map<CanvasEdge>((connection) => {
      const isSelected = selectedLines.has(connection.id)
      const sourceHandle =
        ports
          .get(connection.source)
          ?.find((port) => port.id === connection.id)?.id ??
        autoRoutes.routes.get(connection.id)?.sourceHandle
      const targetHandle =
        ports
          .get(connection.target)
          ?.find((port) => port.id === connection.id)?.id ??
        autoRoutes.routes.get(connection.id)?.targetHandle

      let hidden = false

      if (visibleRegion && !isSelected) {
        const src = places.get(connection.source)
        const tgt = places.get(connection.target)

        if (src && tgt) {
          const minX = Math.min(src.x, tgt.x)
          const minY = Math.min(src.y, tgt.y)
          const maxX = Math.max(src.x + src.width, tgt.x + tgt.width)
          const maxY = Math.max(src.y + src.height, tgt.y + tgt.height)

          hidden = !intersectsRect(
            minX,
            minY,
            maxX - minX,
            maxY - minY,
            visibleRegion,
          )
        }
      }

      const prior = previous.get(connection.id)

      if (
        prior &&
        prior.source === connection.source &&
        prior.target === connection.target &&
        prior.sourceHandle === sourceHandle &&
        prior.targetHandle === targetHandle &&
        prior.label === connection.label &&
        prior.selected === isSelected &&
        Boolean(prior.hidden) === hidden &&
        prior.data?.semantic === connection.semantic
      ) {
        nextMap.set(connection.id, prior)

        return prior
      }

      const nextEdge: CanvasEdge = {
        id: connection.id,
        type: 'board',
        zIndex: isSelected ? 1 : 0,
        source: connection.source,
        target: connection.target,
        sourceHandle,
        targetHandle,
        label: connection.label,
        selected: isSelected,
        hidden,
        data: { semantic: connection.semantic },
      }

      nextMap.set(connection.id, nextEdge)

      return nextEdge
    })

    previous = nextMap

    return result
  }
}

function sharePorts(
  previous: Map<string, Port[]>,
  next: Map<string, Port[]>,
) {
  let reused = previous.size === next.size

  for (const [id, list] of next) {
    const prior = previous.get(id)

    if (
      prior &&
      prior.length === list.length &&
      prior.every(
        (entry, index) =>
          entry.id === list[index].id &&
          entry.type === list[index].type &&
          entry.offset === list[index].offset,
      )
    ) {
      next.set(id, prior)
    } else {
      reused = false
    }
  }

  return reused ? previous : next
}

function shareAutoPorts(
  previous: Map<string, AutoPort[]>,
  next: Map<string, AutoPort[]>,
) {
  let reused = previous.size === next.size

  for (const [id, list] of next) {
    const prior = previous.get(id)

    if (
      prior &&
      prior.length === list.length &&
      prior.every(
        (entry, index) =>
          entry.id === list[index].id &&
          entry.type === list[index].type &&
          entry.side === list[index].side,
      )
    ) {
      next.set(id, prior)
    } else {
      reused = false
    }
  }

  return reused ? previous : next
}

type Props = {
  board: Board
  share?: string
  legend?: boolean
  open: (item: Item) => void
  inspect: (id: string) => void
  search: () => void
  children?: ReactNode
}

function Surface({
  board,
  share,
  legend = false,
  open,
  inspect,
  search,
  children,
}: Props) {
  const t = useText()
  const flow = useReactFlow<CanvasNode>()
  const boardId = board.board!.id
  const presence = usePresence(boardId, !share)
  const canvas = useCanvas(board, { inspect, search, legend })
  const [edge, setEdge] = useState<Connection>()
  const middleDrag = useRef<{ x: number; y: number; moved: boolean } | null>(
    null,
  )
  const [params] = useSearchParams()
  const frameId = params.get('frame')
  const workspaceId = board.workspaceId
  const [viewport] = useState(() =>
    share || frameId || params.has('fit')
      ? undefined
      : cache.getQueryData<Viewport>(['viewport', workspaceId, boardId]),
  )
  const [fitOnLoad] = useState(!viewport && board.placements.length > 0)
  const [initialFit] = useState(() => {
    const fit = boardFit()
    const frame = board.placements.find((place) => place.itemId === frameId)

    if (frame) {
      return frameFit(
        board,
        frame.id,
        legend,
      )
    }

    if (params.has('fit') || !window.matchMedia('(max-width: 719px)').matches) {
      return fit
    }

    const target = board.board?.content?.properties.mobile_focus_id
    const focus = canvas.view.placements.find((place) => place.itemId === target)

    if (!focus) return fit

    return frameFit(
      canvas.view,
      focus.id,
      legend,
    )
  })

  const [initialRegion] = useState<WorldRect | undefined>(() => {
    const targetNodes =
      'nodes' in initialFit && Array.isArray(initialFit.nodes)
        ? initialFit.nodes
        : undefined

    if (targetNodes?.length) {
      const box = bounds(targetNodes)

      return {
        left: box.x - box.width * 0.75,
        top: box.y - box.height * 0.75,
        right: box.x + box.width * 1.75,
        bottom: box.y + box.height * 1.75,
      }
    }

    if (viewport && viewport.zoom > 0) {
      const vw = window.innerWidth / viewport.zoom
      const vh = window.innerHeight / viewport.zoom
      const left = -viewport.x / viewport.zoom
      const top = -viewport.y / viewport.zoom

      return {
        left: left - vw * 0.75,
        top: top - vh * 0.75,
        right: left + vw * 1.75,
        bottom: top + vh * 1.75,
      }
    }

    return undefined
  })

  // Capture the actual view before navigation, even mid-zoom. A frame's
  // focused view must never replace the board's independent viewport.
  useLayoutEffect(() => {
    if (share || frameId) return

    return () => {
      if (flow.viewportInitialized) {
        cache.setQueryData(
          ['viewport', workspaceId, boardId],
          flow.getViewport(),
        )
      }
    }
  }, [share, frameId, flow, workspaceId, boardId])

  useEffect(() => () => useActiveNode.getState().reset(), [boardId])

  const { tool, selected, items, ids, history } = canvas
  const editable = board.canEdit
  const hand = tool === 'hand'
  const first =
    selected.length === 1 ? items.get(selected[0].itemId) : undefined

  const container = selected[0]?.tabId &&
    selected.every((place) => place.groupId === selected[0].groupId)
    ? canvas.places.get(selected[0].groupId)
    : undefined
  const highlights = useMemo(() => {
    const byPlace = new Map<string, string>()

    for (const [index, peer] of presence.peers.entries()) {
      for (const id of peer.selection) {
        if (!byPlace.has(id))
          byPlace.set(id, peerColors[index % peerColors.length])
      }
    }

    return byPlace
  }, [presence.peers])
  const { view } = canvas
  const visibleRegion = useVisibleRegion(
    view.placements.length > CULL_THRESHOLD,
    initialRegion,
  )
  const reusePorts = useMemo(() => createPortCache(), [])
  const reuseAutoPorts = useMemo(() => createAutoPortCache(), [])
  const reuseEdges = useMemo(() => createEdgeCache(), [])
  const ports = useMemo(
    () => reusePorts(connectionPorts(view, items)),
    [reusePorts, view, items],
  )
  const autoRoutes = useMemo(() => {
    const computed = connectionAutoPorts(view, items)

    return {
      handles: reuseAutoPorts(computed.handles),
      routes: computed.routes,
    }
  }, [reuseAutoPorts, view, items])
  const nodes = useCardNodes({
    ports,
    autoPorts: autoRoutes.handles,
    visibleRegion,
    canvas,
    open,
    placements: view.placements,
    highlights,
    editable,
    share,
  })
  const flowNodes = useMemo(
    () => (canvas.uploads.length ? [...nodes, ...canvas.uploads] : nodes),
    [nodes, canvas.uploads],
  )
  const { lines } = canvas
  const edges = useMemo(
    () =>
      reuseEdges(
        view.connections,
        lines,
        ports,
        autoRoutes,
        canvas.places,
        visibleRegion,
      ),
    [
      reuseEdges,
      lines,
      view.connections,
      ports,
      autoRoutes,
      canvas.places,
      visibleRegion,
    ],
  )

  const elevateNodesOnSelect = useMemo(
    () => !board.items.some((item) => defaultLayer(item.kind) < 0),
    [board.items],
  )

  const latestRef = useRef({ canvas, board, editable, share, open, flow })

  useLayoutEffect(() => {
    latestRef.current = { canvas, board, editable, share, open, flow }
  })

  function mouse(x: number, y: number) {
    return flow.screenToFlowPosition({ x, y }, { snapToGrid: false })
  }

  const onNodesChange = useCallback<OnNodesChange<CanvasNode>>((changes) => {
    latestRef.current.canvas.onNodesChange(changes)
  }, [])
  const onEdgesChange = useCallback<OnEdgesChange<CanvasEdge>>((changes) => {
    const selectedChanges = changes.getByType('select')

    if (!selectedChanges.length) return

    latestRef.current.canvas.chooseLines((current) => {
      const next = new Set(current)

      for (const entry of selectedChanges) {
        if (entry.selected) next.add(entry.id)
        else next.delete(entry.id)
      }

      return [...next]
    })
  }, [])
  const onNodeMouseEnter = useCallback((_: unknown, node: CanvasNode) => {
    useActiveNode.getState().setHovered(node.id)
  }, [])
  const onNodeMouseLeave = useCallback(() => {
    useActiveNode.getState().setHovered(undefined)
  }, [])
  const onNodeClick = useCallback((_: unknown, node: CanvasNode) => {
    const { share: isShared, open: openItem } = latestRef.current

    if (isShared && node.type === 'card') openItem(node.data.item)
  }, [])
  const onEdgeDoubleClick = useCallback((_: unknown, line: CanvasEdge) => {
    const { editable: canEdit, board: currentBoard } = latestRef.current

    if (canEdit) {
      setEdge(currentBoard.connections.find((value) => value.id === line.id))
    }
  }, [])
  const onConnect = useCallback((line: FlowConnection) => {
    latestRef.current.canvas.commit({
      connect: [
        {
          id: crypto.randomUUID(),
          source: line.source,
          target: line.target,
          semantic: true,
        },
      ],
    })
  }, [])
  const onDoubleClick = useCallback((event: React.MouseEvent) => {
    if ((event.target as Element).classList.contains('react-flow__pane')) {
      const { canvas: c, flow: f } = latestRef.current

      c.add(
        'note',
        f.screenToFlowPosition(
          { x: event.clientX, y: event.clientY },
          { snapToGrid: false },
        ),
      )
    }
  }, [])
  const onPaneClick = useCallback(() => {
    const { canvas: c } = latestRef.current

    c.edit(undefined)
    c.select([])
    c.chooseLines([])
  }, [])

  return (
    <main
      className="board-root"
      data-tool={tool}
      onFocus={(event) => {
        useActiveNode
          .getState()
          .setFocused(
            event.target.closest<HTMLElement>('.react-flow__node')?.dataset.id,
          )
      }}
      onBlur={() => useActiveNode.getState().setFocused(undefined)}
      onPointerMove={(event) => {
        if (share) return

        presence.cursor(() => mouse(event.clientX, event.clientY), ids)
      }}
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault()
        const point = mouse(event.clientX, event.clientY)

        if (!editable) return
        if (event.dataTransfer.files.length)
          canvas.upload(Array.from(event.dataTransfer.files), point)
        else if (event.dataTransfer.getData('text/uri-list'))
          canvas.link(event.dataTransfer.getData('text/uri-list'), point)
      }}
    >
      <ItemLocationProvider>
      <ViewNavigation board={view} shared={!!share} legend={legend}>
        <ReactFlow<CanvasNode, CanvasEdge>
          onMouseDownCapture={(event) => {
            if (event.button === 1) {
              middleDrag.current = {
                x: event.clientX,
                y: event.clientY,
                moved: false,
              }
            }
          }}
          onMouseMoveCapture={(event) => {
            const drag = middleDrag.current

            if (
              drag &&
              !drag.moved &&
              Math.hypot(event.clientX - drag.x, event.clientY - drag.y) >=
                middleDragThreshold
            ) {
              drag.moved = true
            }
          }}
          onAuxClickCapture={(event) => {
            if (event.button !== 1) return
            const drag = middleDrag.current
            middleDrag.current = null

            if (
              drag &&
              (drag.moved ||
                Math.hypot(event.clientX - drag.x, event.clientY - drag.y) >=
                  middleDragThreshold)
            ) {
              event.preventDefault()
              event.stopPropagation()
            }
          }}
          nodes={flowNodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onNodeMouseEnter={onNodeMouseEnter}
          onNodeMouseLeave={onNodeMouseLeave}
          onNodeClick={onNodeClick}
          onEdgeDoubleClick={onEdgeDoubleClick}
          onConnect={onConnect}
          onDoubleClick={onDoubleClick}
          onPaneClick={onPaneClick}
          elevateNodesOnSelect={elevateNodesOnSelect}
          nodesDraggable={editable && !hand}
          nodesConnectable={editable && !hand}
          connectOnClick={editable}
          elementsSelectable={!hand && !share}
          selectionOnDrag={!hand && !share}
          selectionMode={SelectionMode.Partial}
          multiSelectionKeyCode={multiSelectionKeyCode}
          panOnDrag={hand || share ? true : panButtons}
          panOnScroll
          zoomOnDoubleClick={false}
          snapToGrid={canvas.snap}
          snapGrid={snapGrid}
          minZoom={0.01}
          maxZoom={3}
          defaultViewport={viewport}
          fitView={fitOnLoad}
          fitViewOptions={initialFit}
          deleteKeyCode={null}
          proOptions={proOptions}
        >
          <CanvasDots />
          <EdgeMarkers />
          <ViewportPortal>
            {presence.peers.map((peer, index) => (
              <div
                className="peer"
                key={peer.peer}
                style={{
                  left: peer.x,
                  top: peer.y,
                  color: peerColors[index % peerColors.length],
                }}
              >
                <MousePointer2 fill="currentColor" size={22} />
                <span style={{ background: 'currentColor' }}>
                  <b>{peer.name}</b>
                </span>
              </div>
            ))}
          </ViewportPortal>
        </ReactFlow>
      </ViewNavigation>
      </ItemLocationProvider>
      {(tool === 'draw' || tool === 'lasso') && (
        <Sketch
          tool={tool}
          places={view.placements}
          groupAt={canvas.groupAt}
          commit={history.save}
          select={(ids) => {
            canvas.select(ids)
            canvas.setTool('select')
          }}
        />
      )}
      {children}
      {!share && (
        <div className="live-status" aria-busy={history.pending}>
          {presence.peers.map((peer, i) => (
            <span
              key={peer.peer}
              style={{ color: peerColors[i % peerColors.length] }}
            >
              {peer.name}
            </span>
          ))}
        </div>
      )}
      <Zoom fit={canvas.fit} history={editable ? history : undefined} />
      {editable && (
        <Toolbar
          tool={tool}
          shortcutsOpen={canvas.shortcutsOpen}
          showShortcuts={canvas.showShortcuts}
          changeTool={canvas.setTool}
          add={canvas.add}
          snap={canvas.snap}
          setSnap={canvas.setSnap}
        />
      )}
      {!share && (selected.length > 0 || canvas.lines.length > 0) && (
        <div className="selection-bar float">
          {first && first.version > 0 && (
            <>
              {first.kind === 'board' && (
                <Button variant="ghost" onClick={() => open(first)}>
                  <Archive />
                  {t('Open', 'Открыть')}
                  <ChevronRight />
                </Button>
              )}
              {editable && !displayOf(first) && inlineField(first.kind) && (
                <IconButton
                  label={t('Edit on canvas', 'Изменить на доске')}
                  shortcut="F2"
                  onClick={() => canvas.edit(selected[0].id)}
                >
                  <PencilLine />
                </IconButton>
              )}
              <IconButton
                label={t('Details', 'Сведения')}
                onClick={() => inspect(first.id)}
              >
                <SlidersHorizontal />
              </IconButton>
              {editable && ['record', 'note', 'derivative'].includes(first.kind) && (
                <IconButton
                  label={t('Fit content', 'Высота по содержимому')}
                  aria-pressed={selected[0].autoHeight}
                  onClick={() => canvas.commit({
                    place: [{ ...selected[0], autoHeight: !selected[0].autoHeight }],
                  })}
                >
                  <FoldVertical />
                </IconButton>
              )}
              {editable && ['note', 'record'].includes(first.kind) && (
                <IconButton
                  label={t('Create snapshot', 'Создать снимок карточки')}
                  onClick={() => canvas.snapshot(selected[0])}
                >
                  <CopyPlus />
                </IconButton>
              )}
              {first.content?.url && (
                <IconButton
                  label={t('Open source', 'Открыть источник')}
                  onClick={() =>
                    window.open(
                      first.content!.url,
                      '_blank',
                      'noopener,noreferrer',
                    )
                  }
                >
                  <ExternalLink />
                </IconButton>
              )}
            </>
          )}
          {editable && container && (
            <MoveToTab
              panel={container}
              current={selected[0].tabId}
              move={(id) => canvas.moveToTab(container, id)}
            />
          )}
          {editable && selected.length > 1 && (
            <>
              <span className="px-2 tabular-nums">{selected.length}</span>
              <IconButton
                label={t('Group in a frame', 'Объединить в рамку')}
                onClick={canvas.group}
              >
                <Frame />
              </IconButton>
              <IconButton
                label={t('Align left', 'Выровнять слева')}
                onClick={canvas.align}
              >
                <AlignStartVertical />
              </IconButton>
              <IconButton
                label={t('Auto layout selection', 'Упорядочить выбранное')}
                onClick={canvas.layout}
              >
                <Network />
              </IconButton>
            </>
          )}
          {canvas.lines.length === 1 && editable && (
            <IconButton
              label={t('Edit connection', 'Изменить связь')}
              onClick={() =>
                setEdge(
                  board.connections.find((line) => line.id === canvas.lines[0]),
                )
              }
            >
              <PencilLine />
            </IconButton>
          )}
          {editable && canvas.canCollect && (
            <IconButton
              label={t(
                'Create collection from selection',
                'Создать коллекцию из выбранного',
              )}
              onClick={canvas.collect}
            >
              <Table2 />
            </IconButton>
          )}
          {selected.length > 0 && (
            <IconButton
              label={t('Zoom to selection', 'Приблизить выбранное')}
              onClick={() =>
                void flow.fitView({
                  nodes: selected,
                  includeHiddenNodes: true,
                  padding: { ...boardFit(legend).padding, bottom: 160 },
                  maxZoom: 1.6,
                  duration: 260,
                })
              }
            >
              <Maximize2 />
            </IconButton>
          )}
          {editable && (
            <IconButton
              className="text-destructive"
              label={t('Remove from board', 'Убрать с доски')}
              onClick={canvas.remove}
            >
              <Trash2 />
            </IconButton>
          )}
        </div>
      )}
      {edge && (
        <Modal
          title={t('Connection', 'Связь')}
          close={() => setEdge(undefined)}
        >
          <form
            className="stack"
            onSubmit={(event) => {
              event.preventDefault()
              canvas.commit({ connect: [edge] }, () => setEdge(undefined))
            }}
          >
            <input
              autoFocus
              aria-label={t('Label', 'Подпись')}
              value={edge.label}
              onChange={(event) =>
                setEdge({ ...edge, label: event.target.value })
              }
            />
            <label className="row">
              <input
                type="checkbox"
                checked={edge.semantic}
                onChange={(event) =>
                  setEdge({ ...edge, semantic: event.target.checked })
                }
              />
              {t('Show in backlinks', 'Показывать в обратных ссылках')}
            </label>
            <div className="row">
              {(['sourceOffset', 'targetOffset'] as const).map((field) => (
                <label key={field} className="field flex-1">
                  {field === 'sourceOffset'
                    ? t('Start height (%)', 'Начало по высоте (%)')
                    : t('End height (%)', 'Конец по высоте (%)')}
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step="any"
                    placeholder={t('Auto', 'Авто')}
                    value={
                      edge[field] === undefined
                        ? ''
                        : Number((edge[field] * 100).toFixed(4))
                    }
                    onChange={({ currentTarget }) =>
                      setEdge({
                        ...edge,
                        [field]: currentTarget.value
                          ? currentTarget.valueAsNumber / 100
                          : undefined,
                      })
                    }
                  />
                </label>
              ))}
            </div>
            <Button>{t('Save', 'Сохранить')}</Button>
          </form>
        </Modal>
      )}
    </main>
  )
}

export function Canvas(props: Props) {
  return (
    <ReactFlowProvider>
      <Surface {...props} />
    </ReactFlowProvider>
  )
}
