import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router'
import {
  Background,
  MarkerType,
  ReactFlow,
  ReactFlowProvider,
  SelectionMode,
  ViewportPortal,
  useReactFlow,
  type Edge,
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
import { frameFit } from './BoardLegend'
import { MoveToTab } from './TabView'
import { ViewNavigation } from './NavigationBlocks'
import { displayOf, connectionAutoPorts, connectionPorts } from './blocks'
import { boardFit, defaultLayer, inlineField } from './model'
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
const peerColors = ['#3155f5', '#c43950', '#457023', '#b83778']
const middleDragThreshold = 4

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
  const [hovered, hover] = useState<string>()
  const [focused, focus] = useState<string>()
  const middleDrag = useRef<{ x: number; y: number; moved: boolean } | null>(
    null,
  )
  const active = hovered ?? focused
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
  const ports = useMemo(() => connectionPorts(view, items), [view, items])
  const autoRoutes = useMemo(() => connectionAutoPorts(view, items), [view, items])
  const nodes = useCardNodes({
    ports,
    autoPorts: autoRoutes.handles,
    canvas,
    open,
    placements: view.placements,
    highlights,
    editable,
    share,
  })
  const { lines } = canvas
  const edges = useMemo(() => {
    const selected = new Set(lines)

    return view.connections.map<Edge>((connection) => {
      const connected =
        active === connection.source || active === connection.target
      const emphasized = connected || selected.has(connection.id)
      const color = emphasized
        ? 'var(--blue)'
        : connection.semantic
          ? '#5387ff'
          : '#8999af'

      return {
        id: connection.id,
        className: connected ? 'connected-edge' : undefined,
        zIndex: emphasized ? 1 : 0,
        source: connection.source,
        target: connection.target,
        sourceHandle:
          ports
            .get(connection.source)
            ?.find((port) => port.id === connection.id)?.id ??
          autoRoutes.routes.get(connection.id)?.sourceHandle,
        targetHandle:
          ports
            .get(connection.target)
            ?.find((port) => port.id === connection.id)?.id ??
          autoRoutes.routes.get(connection.id)?.targetHandle,
        type: 'default',
        label: connection.label,
        selected: selected.has(connection.id),
        labelStyle: {
          fill: emphasized ? 'var(--blue)' : 'var(--subtle)',
          fontSize: 11,
        },
        labelBgPadding: [8, 5],
        labelBgStyle: { fill: 'var(--surface)', stroke: 'var(--line)' },
        labelBgBorderRadius: 6,
        style: {
          stroke: color,
          strokeWidth: emphasized ? 2.8 : 1.8,
          strokeDasharray: connection.semantic ? undefined : '6 5',
        },
        markerEnd: {
          type: MarkerType.ArrowClosed,
          color,
          width: 15,
          height: 15,
        },
      }
    })
  }, [lines, view.connections, active, ports, autoRoutes])

  function mouse(x: number, y: number) {
    return flow.screenToFlowPosition({ x, y }, { snapToGrid: false })
  }

  return (
    <main
      className="board-root"
      data-tool={tool}
      onFocus={(event) => {
        focus(
          event.target.closest<HTMLElement>('.react-flow__node')?.dataset.id,
        )
      }}
      onBlur={() => focus(undefined)}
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
      <ViewNavigation board={view} shared={!!share} legend={legend}>
        <ReactFlow<CanvasNode, Edge>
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
          nodes={canvas.uploads.length ? [...nodes, ...canvas.uploads] : nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          onNodesChange={canvas.onNodesChange}
          onEdgesChange={(changes) => {
            for (const entry of changes.getByType('select')) {
              canvas.chooseLines((lines) =>
                entry.selected
                  ? [...new Set([...lines, entry.id])]
                  : lines.filter((id) => id !== entry.id),
              )
            }
          }}
          onNodeMouseEnter={(_, node) => hover(node.id)}
          onNodeMouseLeave={() => hover(undefined)}
          onNodeClick={(_, node) => {
            if (share && node.type === 'card') open(node.data.item)
          }}
          onEdgeDoubleClick={(_, line) => {
            if (editable)
              setEdge(board.connections.find((value) => value.id === line.id))
          }}
          onConnect={(line) =>
            canvas.commit({
              connect: [
                {
                  id: crypto.randomUUID(),
                  source: line.source,
                  target: line.target,
                  semantic: true,
                },
              ],
            })
          }
          onDoubleClick={(event) => {
            if (
              (event.target as Element).classList.contains('react-flow__pane')
            ) {
              canvas.add('note', mouse(event.clientX, event.clientY))
            }
          }}
          onPaneClick={() => {
            canvas.edit(undefined)
            canvas.select([])
            canvas.chooseLines([])
          }}
          elevateNodesOnSelect={!board.items.some((item) => defaultLayer(item.kind) < 0)}
          nodesDraggable={editable && !hand}
          nodesConnectable={editable && !hand}
          connectOnClick={editable}
          elementsSelectable={!hand && !share}
          selectionOnDrag={!hand && !share}
          selectionMode={SelectionMode.Partial}
          multiSelectionKeyCode={['Shift', 'Meta', 'Control']}
          panOnDrag={hand || share ? true : [1, 2]}
          panOnScroll
          zoomOnDoubleClick={false}
          snapToGrid={canvas.snap}
          snapGrid={[12, 12]}
          minZoom={0.01}
          maxZoom={3}
          defaultViewport={viewport}
          fitView={fitOnLoad}
          fitViewOptions={initialFit}
          deleteKeyCode={null}
          proOptions={{ hideAttribution: true }}
        >
          <Background color="var(--dots)" gap={24} size={1} />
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
