import { useState, type ReactNode } from 'react'
import {
  Background,
  MarkerType,
  ReactFlow,
  ReactFlowProvider,
  SelectionMode,
  ViewportPortal,
  useReactFlow,
  type Edge,
} from '@xyflow/react'
import {
  AlignStartVertical,
  Archive,
  Bot,
  ChevronRight,
  ExternalLink,
  Frame,
  Maximize2,
  MousePointer2,
  Network,
  PencilLine,
  Table2,
  Trash2,
} from 'lucide-react'
import type { Board, Connection, Item } from '@/gen/mind/v1/board_pb'
import { IconButton, Modal } from '@/components/kit'
import { Button } from '@/components/ui/button'
import { useText } from '@/lib/locale'
import { usePresence } from '@/lib/live'
import { Card, type CardNode } from './Card'
import { kindName } from './model'
import { useCanvas } from './useCanvas'
import { Toolbar, Zoom } from './Toolbar'
import { Sketch } from './Sketch'
import '@xyflow/react/dist/style.css'
import './canvas.css'
import './cards.css'

const nodeTypes = { card: Card }
const peerColors = ['#3155f5', '#c43950', '#457023', '#b83778']

type Props = {
  board: Board
  share?: string
  open: (item: Item) => void
  inspect: (id: string) => void
  search: () => void
  ask?: (places: string[]) => void
  children?: ReactNode
}

function Surface({
  board,
  share,
  open,
  inspect,
  search,
  ask,
  children,
}: Props) {
  const t = useText()
  const flow = useReactFlow<CardNode>()
  const boardId = board.board!.id
  const presence = usePresence(boardId, !share)
  const canvas = useCanvas(board, { inspect, search, ask })
  const [edge, setEdge] = useState<Connection>()
  const { tool, selected, items, ids, history } = canvas
  const editable = board.canEdit
  const hand = tool === 'hand'
  const first =
    selected.length === 1 ? items.get(selected[0].itemId) : undefined

  const nodes = board.placements.flatMap<CardNode>((place) => {
    const item = items.get(place.itemId)

    if (!item) return []

    const { x, y, width, height } = { ...place, ...canvas.moving[place.id] }
    const peer = presence.peers.findIndex((peer) =>
      peer.selection.includes(place.id),
    )

    return [
      {
        id: place.id,
        data: {
          item,
          place,
          editable,
          share,
          inspect: () => {
            if (editable && ['note', 'text', 'checklist'].includes(item.kind))
              canvas.edit(place.id)
            else open(item)
          },
          editing: editable && canvas.editing === place.id,
          finish: () => canvas.edit(undefined),
          resize: canvas.resize,
          branch: canvas.branch,
          toggle: canvas.toggle,
          highlight:
            peer >= 0 ? peerColors[peer % peerColors.length] : undefined,
        },
        position: { x, y },
        width,
        height,
        zIndex: place.layer,
        ariaLabel: item.content?.title || item.kind,
        selected: ids.includes(place.id),
        type: 'card',
      },
    ]
  })
  const edges = board.connections.map<Edge>((connection) => ({
    id: connection.id,
    source: connection.source,
    target: connection.target,
    type: 'default',
    label: connection.label,
    selected: canvas.lines.includes(connection.id),
    labelStyle: { fill: 'var(--ink)', fontSize: 12 },
    labelBgStyle: { fill: 'var(--surface)', stroke: 'var(--line)' },
    labelBgBorderRadius: 6,
    style: {
      stroke: canvas.lines.includes(connection.id)
        ? 'var(--blue)'
        : 'var(--subtle)',
      strokeWidth: 1.75,
      strokeDasharray: connection.semantic ? undefined : '6 5',
    },
    markerEnd: { type: MarkerType.ArrowClosed, color: 'var(--subtle)' },
  }))

  function mouse(x: number, y: number) {
    return flow.screenToFlowPosition({ x, y }, { snapToGrid: false })
  }

  return (
    <main
      className="board-root"
      data-tool={tool}
      onPointerMove={(event) => {
        if (share) return

        const point = mouse(event.clientX, event.clientY)
        presence.cursor(point.x, point.y, ids)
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
      <ReactFlow<CardNode, Edge>
        nodes={nodes}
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
        onNodeDragStop={(_, node, moved) =>
          canvas.moveFinished(moved.length ? moved : [node])
        }
        onSelectionDragStop={(_, moved) => canvas.moveFinished(moved)}
        onNodeClick={(_, node) => {
          if (share) open(node.data.item)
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
        minZoom={0.08}
        maxZoom={3}
        fitView={nodes.length > 0}
        fitViewOptions={{ padding: 0.24, maxZoom: 1 }}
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
      {(tool === 'draw' || tool === 'lasso') && (
        <Sketch
          tool={tool}
          places={board.placements}
          commit={canvas.commit}
          select={(ids) => {
            canvas.select(ids)
            canvas.setTool('select')
          }}
        />
      )}
      {children}
      {!share && (
        <div className="live-status" aria-live="polite">
          {canvas.uploading ||
            (!presence.connected
              ? t('Connecting…', 'Подключение…')
              : history.pending
                ? t('Saving…', 'Сохранение…')
                : '')}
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
      <Zoom history={editable ? history : undefined} />
      {editable && (
        <Toolbar
          tool={tool}
          changeTool={canvas.setTool}
          add={canvas.add}
          upload={canvas.upload}
          snap={canvas.snap}
          setSnap={canvas.setSnap}
        />
      )}
      {!share && (selected.length > 0 || canvas.lines.length > 0) && (
        <div className="selection-bar float">
          {first && (
            <>
              {first.kind === 'board' && (
                <Button variant="ghost" onClick={() => open(first)}>
                  <Archive />
                  {t('Open', 'Открыть')}
                  <ChevronRight />
                </Button>
              )}
              <IconButton
                label={t('Details', 'Сведения')}
                onClick={() => inspect(first.id)}
              >
                <PencilLine />
              </IconButton>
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
                  padding: 0.4,
                  maxZoom: 1.6,
                  duration: 260,
                })
              }
            >
              <Maximize2 />
            </IconButton>
          )}
          {selected.length > 0 && editable && ask && (
            <IconButton
              label={t('Ask about selection', 'Спросить о выделении')}
              onClick={() => ask(ids)}
            >
              <Bot />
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
            <Button>{t('Save', 'Сохранить')}</Button>
          </form>
        </Modal>
      )}
      {canvas.naming && (
        <Modal
          title={kindName(canvas.naming.kind, t)}
          close={() => canvas.nameNew(undefined)}
        >
          <form
            className="stack"
            onSubmit={(event) => {
              event.preventDefault()
              canvas.createNamed(
                String(new FormData(event.currentTarget).get('name')),
              )
            }}
          >
            <label className="field">
              {t('Name', 'Название')}
              <input autoFocus name="name" required maxLength={120} />
            </label>
            {canvas.naming.collectionItemIds && (
              <p className="hint">
                {t('Selected cards', 'Выбрано карточек')} ·{' '}
                {canvas.naming.collectionItemIds.length}
                <br />
                {t(
                  'The originals stay on the board. Edit them in either place.',
                  'Карточки останутся на доске. Изменения будут видны и там, и в коллекции.',
                )}
              </p>
            )}
            <Button type="submit" disabled={history.pending}>
              {t('Create', 'Создать')}
            </Button>
          </form>
        </Modal>
      )}
      {canvas.bookmark && (
        <Modal
          title={t('Add link', 'Добавить ссылку')}
          close={() => canvas.addBookmark(undefined)}
        >
          <form
            className="stack"
            onSubmit={(event) => {
              event.preventDefault()
              canvas.link(String(new FormData(event.currentTarget).get('url')))
            }}
          >
            <input
              autoFocus
              name="url"
              aria-label="URL"
              type="url"
              placeholder="https://"
              required
            />
            <Button>{t('Add link', 'Добавить ссылку')}</Button>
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
