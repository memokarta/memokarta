import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useReactFlow, type XYPosition } from '@xyflow/react'
import {
  Archive,
  BringToFront,
  Copy,
  ExternalLink,
  FileText,
  Frame,
  Hash,
  Image,
  ImageDown,
  ImagePlus,
  Maximize2,
  Network,
  PencilLine,
  Redo2,
  Scan,
  SendToBack,
  SlidersHorizontal,
  StickyNote,
  Trash2,
  Type,
  Undo2,
  Ungroup,
  Waypoints,
} from 'lucide-react'
import type { Board, Connection, Item } from '@/gen/mind/v1/board_pb'
import { shortcutLabel } from '@/components/kit'
import { useText } from '@/lib/locale'
import { isPreviewableMedia } from '@/lib/media'
import { displayOf } from './blocks'
import { boardFit, inlineField } from './model'
import type { CanvasNode, useCanvas } from './useCanvas'
import './context-menu.css'

export type ContextMenuState = {
  x: number
  y: number
  target: 'selection' | 'edge' | 'pane'
  flowPoint: XYPosition
}

type Props = {
  menu: ContextMenuState
  board: Board
  canvas: ReturnType<typeof useCanvas>
  legend: boolean
  open: (item: Item) => void
  inspect: (id: string) => void
  preview: (id: string) => void
  editEdge: (edge: Connection) => void
  close: () => void
}

const MENU_MARGIN = 10

export function CanvasContextMenu({
  menu,
  board,
  canvas,
  legend,
  open,
  inspect,
  preview,
  editEdge,
  close,
}: Props) {
  const t = useText()
  const flow = useReactFlow<CanvasNode>()
  const ref = useRef<HTMLDivElement>(null)
  const [coords, setCoords] = useState({ left: menu.x, top: menu.y })

  useLayoutEffect(() => {
    const el = ref.current

    if (!el) return

    const rect = el.getBoundingClientRect()
    const left = Math.max(
      MENU_MARGIN,
      Math.min(menu.x, window.innerWidth - rect.width - MENU_MARGIN),
    )
    const top = Math.max(
      MENU_MARGIN,
      Math.min(menu.y, window.innerHeight - rect.height - MENU_MARGIN),
    )

    setCoords({ left, top })
  }, [menu.x, menu.y])

  useEffect(() => {
    function onPointerDown(event: PointerEvent) {
      if (ref.current?.contains(event.target as Node)) return
      close()
    }

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        close()
      }
    }

    window.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('keydown', onKeyDown, true)

    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('keydown', onKeyDown, true)
    }
  }, [close])

  const { selected, items, lines, history } = canvas
  const editable = board.canEdit
  const first =
    selected.length === 1 ? items.get(selected[0].itemId) : undefined
  const hasUnsaved = selected.some((place) => !items.get(place.itemId)?.version)
  const canReorder = editable && canvas.view.placements.length > selected.length

  function run(action: () => void) {
    close()
    action()
  }

  return createPortal(
    <div
      ref={ref}
      className="board-context-menu"
      role="menu"
      aria-label={t('Context menu', 'Контекстное меню')}
      style={{ left: `${coords.left}px`, top: `${coords.top}px` }}
      onContextMenu={(event) => event.preventDefault()}
    >
      {menu.target === 'selection' && selected.length > 0 && (
        <>
          {first && first.version > 0 && (
            <>
              {first.kind === 'board' && (
                <button
                  type="button"
                  role="menuitem"
                  className="context-menu-item"
                  onClick={() => run(() => open(first))}
                >
                  <Archive size={16} />
                  <span>{t('Open', 'Открыть')}</span>
                </button>
              )}
              {isPreviewableMedia(first) && (
                <button
                  type="button"
                  role="menuitem"
                  className="context-menu-item"
                  onClick={() => run(() => preview(first.id))}
                >
                  <Maximize2 size={16} />
                  <span>{t('Preview', 'Просмотр')}</span>
                  <kbd>Space</kbd>
                </button>
              )}
              {editable && !displayOf(first) && inlineField(first.kind) && (
                <button
                  type="button"
                  role="menuitem"
                  className="context-menu-item"
                  onClick={() => run(() => canvas.edit(selected[0].id))}
                >
                  <PencilLine size={16} />
                  <span>{t('Edit on canvas', 'Изменить на доске')}</span>
                  <kbd>F2</kbd>
                </button>
              )}
              <button
                type="button"
                role="menuitem"
                className="context-menu-item"
                onClick={() => run(() => inspect(first.id))}
              >
                <SlidersHorizontal size={16} />
                <span>{t('Details', 'Сведения')}</span>
                <kbd>Enter</kbd>
              </button>
              {first.content?.url && (
                <button
                  type="button"
                  role="menuitem"
                  className="context-menu-item"
                  onClick={() =>
                    run(() =>
                      window.open(
                        first.content!.url,
                        '_blank',
                        'noopener,noreferrer',
                      ),
                    )
                  }
                >
                  <ExternalLink size={16} />
                  <span>{t('Open source', 'Открыть источник')}</span>
                </button>
              )}
              <div className="context-menu-sep" role="separator" />
            </>
          )}
          <button
            type="button"
            role="menuitem"
            className="context-menu-item"
            onClick={() => run(() => void canvas.copyIds())}
          >
            <Hash size={16} />
            <span>
              {selected.length === 1
                ? t('Copy ID', 'Скопировать ID')
                : t('Copy IDs', 'Скопировать ID')}
            </span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="context-menu-item"
            disabled={canvas.exporting || hasUnsaved}
            onClick={() => run(() => void canvas.copyPng())}
          >
            <Image size={16} />
            <span>{t('Copy as PNG', 'Скопировать как PNG')}</span>
            <kbd>{shortcutLabel('⇧ ⌘ C')}</kbd>
          </button>
          <button
            type="button"
            role="menuitem"
            className="context-menu-item"
            disabled={canvas.exporting || hasUnsaved}
            onClick={() => run(() => void canvas.savePng())}
          >
            <ImageDown size={16} />
            <span>{t('Save as PNG', 'Сохранить как PNG')}</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="context-menu-item"
            onClick={() => run(() => void canvas.copyMarkdown())}
          >
            <FileText size={16} />
            <span>{t('Copy as Markdown', 'Скопировать как Markdown')}</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="context-menu-item"
            onClick={() =>
              run(() =>
                void flow.fitView({
                  nodes: selected,
                  includeHiddenNodes: true,
                  padding: { ...boardFit(legend).padding, bottom: 160 },
                  maxZoom: 1.6,
                  duration: 260,
                }),
              )
            }
          >
            <Scan size={16} />
            <span>{t('Zoom to selection', 'Приблизить выбранное')}</span>
          </button>
          {canvas.hasConnected && (
            <button
              type="button"
              role="menuitem"
              className="context-menu-item"
              onClick={() => run(canvas.selectConnected)}
            >
              <Waypoints size={16} />
              <span>{t('Select connected', 'Выбрать связанные')}</span>
            </button>
          )}
          {editable && (
            <>
              <div className="context-menu-sep" role="separator" />
              <button
                type="button"
                role="menuitem"
                className="context-menu-item"
                onClick={() => run(canvas.duplicate)}
              >
                <Copy size={16} />
                <span>{t('Duplicate', 'Дублировать')}</span>
                <kbd>{shortcutLabel('⌘ D')}</kbd>
              </button>
              {selected.length > 1 && (
                <>
                  <button
                    type="button"
                    role="menuitem"
                    className="context-menu-item"
                    onClick={() => run(canvas.group)}
                  >
                    <Frame size={16} />
                    <span>{t('Group in a frame', 'Объединить в рамку')}</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="context-menu-item"
                    onClick={() => run(canvas.layout)}
                  >
                    <Network size={16} />
                    <span>
                      {t('Auto layout selection', 'Упорядочить выбранное')}
                    </span>
                  </button>
                </>
              )}
              {canReorder && (
                <>
                  <button
                    type="button"
                    role="menuitem"
                    className="context-menu-item"
                    onClick={() => run(() => canvas.order('front'))}
                  >
                    <BringToFront size={16} />
                    <span>{t('Bring to front', 'На передний план')}</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="context-menu-item"
                    onClick={() => run(() => canvas.order('back'))}
                  >
                    <SendToBack size={16} />
                    <span>{t('Send to back', 'На задний план')}</span>
                  </button>
                </>
              )}
              {canvas.canDetach && (
                <button
                  type="button"
                  role="menuitem"
                  className="context-menu-item"
                  onClick={() => run(canvas.detach)}
                >
                  <Ungroup size={16} />
                  <span>
                    {canvas.detachesFrame
                      ? t('Ungroup frame', 'Разгруппировать рамку')
                      : t('Remove from frame', 'Вынести из рамки')}
                  </span>
                </button>
              )}
              <div className="context-menu-sep" role="separator" />
              <button
                type="button"
                role="menuitem"
                className="context-menu-item is-destructive"
                onClick={() => run(canvas.remove)}
              >
                <Trash2 size={16} />
                <span>{t('Remove from board', 'Убрать с доски')}</span>
                <kbd>Del</kbd>
              </button>
            </>
          )}
        </>
      )}

      {menu.target === 'edge' && lines.length > 0 && (
        <>
          {editable && lines.length === 1 && (
            <button
              type="button"
              role="menuitem"
              className="context-menu-item"
              onClick={() =>
                run(() => {
                  const match = board.connections.find(
                    (line) => line.id === lines[0],
                  )

                  if (match) editEdge(match)
                })
              }
            >
              <PencilLine size={16} />
              <span>{t('Edit connection', 'Изменить связь')}</span>
            </button>
          )}
          {editable && (
            <button
              type="button"
              role="menuitem"
              className="context-menu-item is-destructive"
              onClick={() => run(canvas.remove)}
            >
              <Trash2 size={16} />
              <span>{t('Remove from board', 'Убрать с доски')}</span>
              <kbd>Del</kbd>
            </button>
          )}
        </>
      )}

      {menu.target === 'pane' && (
        <>
          {editable && (
            <>
              <button
                type="button"
                role="menuitem"
                className="context-menu-item"
                onClick={() => run(() => canvas.add('note', menu.flowPoint))}
              >
                <StickyNote size={16} />
                <span>{t('Add note', 'Добавить заметку')}</span>
                <kbd>N</kbd>
              </button>
              <button
                type="button"
                role="menuitem"
                className="context-menu-item"
                onClick={() => run(() => canvas.add('text', menu.flowPoint))}
              >
                <Type size={16} />
                <span>{t('Add text', 'Добавить текст')}</span>
                <kbd>T</kbd>
              </button>
              <button
                type="button"
                role="menuitem"
                className="context-menu-item"
                onClick={() =>
                  run(() => canvas.add('document', menu.flowPoint))
                }
              >
                <FileText size={16} />
                <span>{t('Add document', 'Добавить документ')}</span>
                <kbd>D</kbd>
              </button>
              <button
                type="button"
                role="menuitem"
                className="context-menu-item"
                onClick={() => run(() => canvas.add('frame', menu.flowPoint))}
              >
                <Frame size={16} />
                <span>{t('Add frame', 'Добавить рамку')}</span>
                <kbd>F</kbd>
              </button>
              <button
                type="button"
                role="menuitem"
                className="context-menu-item"
                onClick={() => run(() => canvas.add('image', menu.flowPoint))}
              >
                <ImagePlus size={16} />
                <span>
                  {t('Upload image or file', 'Загрузить изображение или файл')}
                </span>
                <kbd>I</kbd>
              </button>
              <div className="context-menu-sep" role="separator" />
              <button
                type="button"
                role="menuitem"
                className="context-menu-item"
                disabled={!history.canUndo}
                onClick={() => run(history.undo)}
              >
                <Undo2 size={16} />
                <span>{t('Undo', 'Отменить')}</span>
                <kbd>{shortcutLabel('⌘ Z')}</kbd>
              </button>
              <button
                type="button"
                role="menuitem"
                className="context-menu-item"
                disabled={!history.canRedo}
                onClick={() => run(history.redo)}
              >
                <Redo2 size={16} />
                <span>{t('Redo', 'Повторить')}</span>
                <kbd>{shortcutLabel('⇧ ⌘ Z')}</kbd>
              </button>
              <div className="context-menu-sep" role="separator" />
            </>
          )}
          <button
            type="button"
            role="menuitem"
            className="context-menu-item"
            onClick={() => run(canvas.fit)}
          >
            <Scan size={16} />
            <span>{t('Fit board', 'Показать всю доску')}</span>
            <kbd>1</kbd>
          </button>
        </>
      )}
    </div>,
    document.body,
  )
}
