import { useRef, useState } from 'react'
import {
  ViewportPortal,
  useReactFlow,
  useViewport,
  type XYPosition,
} from '@xyflow/react'
import {
  Check,
  Hand,
  ImagePlus,
  Keyboard,
  Lasso,
  Maximize,
  Minus,
  MousePointer2,
  Pencil,
  Plus,
  Redo2,
  Undo2,
} from 'lucide-react'
import { IconButton, Modal, shortcutLabel } from '@/components/kit'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useText } from '@/lib/locale'
import { kindName, kinds, shortcuts, type Kind, type Tool } from './model'
import type { useChanges } from './useChanges'
import { useToolDrag } from './useToolDrag'

type Props = {
  tool: Tool
  changeTool: (tool: Tool) => void
  add: (kind: Kind, point?: XYPosition) => void
  upload: (files: File[], point?: XYPosition) => void
  snap: boolean
  setSnap: (value: boolean) => void
  shortcutsOpen: boolean
  showShortcuts: (value: boolean) => void
}

function KeyboardHelp({ close }: { close: () => void }) {
  const t = useText()
  const actions = [
    [t('Search workspace', 'Поиск в пространстве'), '⌘ K'],
    [t('Select all cards', 'Выбрать все карточки'), '⌘ A'],
    [t('Edit on canvas', 'Изменить на доске'), 'F2'],
    [
      t('Select multiple cards', 'Выбрать несколько карточек'),
      t('Shift + click', 'Shift + клик'),
    ],
    [t('Open details', 'Открыть сведения'), 'Enter'],
    [t('Undo', 'Отменить'), '⌘ Z'],
    [t('Redo', 'Повторить'), '⇧ ⌘ Z'],
    [t('Pan', 'Перемещение'), 'H'],
    [t('Select', 'Выбор'), 'V'],
    [t('Draw', 'Рисовать'), 'P'],
    [t('Fit board', 'Показать всю доску'), '1'],
    ...Object.entries(shortcuts).map(([kind, key]) => [kindName(kind, t), key]),
  ]

  return (
    <Modal title={t('Keyboard shortcuts', 'Горячие клавиши')} close={close}>
      <p className="hint">
        {t(
          'Drag a tool onto the board to place a card. Double-click empty space to write a note. Paste a link, image or text anywhere on the board.',
          'Перетащите инструмент на доску, чтобы добавить карточку. Дважды нажмите на свободное место для заметки. Вставляйте ссылки, изображения и текст прямо на доску.',
        )}
      </p>
      <dl className="grid gap-2">
        {actions.map(([label, key]) => (
          <div className="between" key={key}>
            <dt>{label}</dt>
            <dd>
              <kbd className="rounded border bg-muted px-2 py-1">
                {shortcutLabel(key)}
              </kbd>
            </dd>
          </div>
        ))}
      </dl>
    </Modal>
  )
}

function ToolPreview({ kind, point }: { kind: Kind; point: XYPosition }) {
  const t = useText()
  const { width, height, color, icon: Icon } = kinds[kind]

  return (
    <ViewportPortal>
      <div
        className="card-face tool-preview"
        data-color={color}
        aria-hidden
        style={{ width, height, left: point.x, top: point.y }}
      >
        <Icon size={20} />
        {kind === 'image'
          ? t('Image or file', 'Изображение или файл')
          : kindName(kind, t)}
      </div>
    </ViewportPortal>
  )
}

export function Toolbar({
  tool,
  changeTool,
  add,
  upload,
  snap,
  setSnap,
  shortcutsOpen,
  showShortcuts,
}: Props) {
  const t = useText()
  const input = useRef<HTMLInputElement>(null)
  const uploadPoint = useRef<XYPosition>(undefined)
  const [more, setMore] = useState(false)
  const primary: Kind[] = ['note', 'text', 'document', 'board', 'bookmark']
  const drag = useToolDrag(
    () => setMore(false),
    (kind, point) => {
      if (kind === 'image') chooseFiles(point)
      else add(kind, point)
    },
  )

  function chooseFiles(point?: XYPosition) {
    uploadPoint.current = point
    input.current?.click()
  }

  return (
    <div
      {...drag.handlers}
      className="dock float"
      data-dragging={!!drag.preview}
      role="toolbar"
      aria-label={t('Board tools', 'Инструменты доски')}
    >
      {drag.preview && <ToolPreview {...drag.preview} />}
      <input
        type="file"
        hidden
        ref={input}
        multiple
        onChange={(event) => {
          upload(Array.from(event.target.files || []), uploadPoint.current)
          uploadPoint.current = undefined
          event.target.value = ''
        }}
      />
      <IconButton
        label={t('Select', 'Выбор')}
        shortcut="V"
        aria-pressed={tool === 'select'}
        onClick={() => changeTool('select')}
      >
        <MousePointer2 fill="currentColor" />
      </IconButton>
      <IconButton
        label={t('Pan', 'Перемещение')}
        shortcut="H"
        aria-pressed={tool === 'hand'}
        onClick={() => changeTool('hand')}
      >
        <Hand />
      </IconButton>
      <Separator orientation="vertical" />
      {primary.map((kind) => {
        const Icon = kinds[kind].icon

        return (
          <IconButton
            key={kind}
            label={kindName(kind, t)}
            shortcut={shortcuts[kind]}
            data-kind={kind}
            onPointerDown={drag.start(kind)}
            onClick={() => add(kind)}
          >
            <Icon />
          </IconButton>
        )
      })}
      <IconButton
        label={t('Upload image or file', 'Загрузить изображение или файл')}
        data-kind="image"
        onPointerDown={drag.start('image')}
        onClick={() => chooseFiles()}
      >
        <ImagePlus />
      </IconButton>
      <IconButton
        label={t('Draw', 'Рисовать')}
        shortcut="P"
        aria-pressed={tool === 'draw'}
        onClick={() => changeTool('draw')}
      >
        <Pencil />
      </IconButton>
      <Separator orientation="vertical" />
      <DropdownMenu open={more} onOpenChange={setMore} modal={false}>
        <DropdownMenuTrigger asChild>
          <Button
            size="icon"
            variant="ghost"
            aria-label={t('More tools', 'Ещё инструменты')}
          >
            <Plus />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          className="tool-menu"
          side="top"
          align="end"
          sideOffset={14}
          onCloseAutoFocus={(event) => {
            if (document.activeElement?.closest('.card-face')) {
              event.preventDefault()
            }
          }}
        >
          {(
            [
              'checklist',
              'record',
              'collection',
              'shape',
              'frame',
              'column',
              ...primary,
            ] as Kind[]
          ).map((kind) => {
            const Icon = kinds[kind].icon

            return (
              <DropdownMenuItem
                key={kind}
                data-kind={kind}
                aria-label={kindName(kind, t)}
                aria-keyshortcuts={shortcuts[kind]}
                className={primary.includes(kind) ? 'mobile-tool' : ''}
                onPointerDown={drag.start(kind)}
                onSelect={() => add(kind)}
              >
                <Icon />
                {kindName(kind, t)}
                <kbd className="ml-auto">{shortcuts[kind]}</kbd>
              </DropdownMenuItem>
            )
          })}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => changeTool('lasso')}>
            <Lasso />
            {t('Lasso select', 'Лассо')}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setSnap(!snap)}>
            {t('Snap to grid', 'Привязка к сетке')}
            {snap && <Check className="ml-auto" />}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => showShortcuts(true)}>
            <Keyboard />
            {t('Keyboard shortcuts', 'Горячие клавиши')}
            <kbd className="ml-auto">?</kbd>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {shortcutsOpen && <KeyboardHelp close={() => showShortcuts(false)} />}
    </div>
  )
}

export function Zoom({ history }: { history?: ReturnType<typeof useChanges> }) {
  const t = useText()
  const flow = useReactFlow()
  const { zoom } = useViewport()

  return (
    <div className="zoom float">
      {history && (
        <>
          <IconButton
            label={t('Undo', 'Отменить')}
            shortcut="⌘ Z"
            disabled={!history.canUndo}
            onClick={history.undo}
          >
            <Undo2 />
          </IconButton>
          <IconButton
            label={t('Redo', 'Повторить')}
            shortcut="⇧ ⌘ Z"
            disabled={!history.canRedo}
            onClick={history.redo}
          >
            <Redo2 />
          </IconButton>
          <Separator orientation="vertical" />
        </>
      )}
      <IconButton
        label={t('Zoom out', 'Отдалить')}
        onClick={() => void flow.zoomOut({ duration: 180 })}
      >
        <Minus />
      </IconButton>
      <button
        className="zoom-value"
        aria-label={t('Reset zoom', 'Сбросить масштаб')}
        onClick={() => void flow.zoomTo(1, { duration: 180 })}
      >
        {Math.round(zoom * 100)}%
      </button>
      <IconButton
        label={t('Zoom in', 'Приблизить')}
        onClick={() => void flow.zoomIn({ duration: 180 })}
      >
        <Plus />
      </IconButton>
      <IconButton
        label={t('Fit board', 'Показать всю доску')}
        shortcut="1"
        onClick={() =>
          void flow.fitView({ duration: 260, padding: 0.22, maxZoom: 1 })
        }
      >
        <Maximize />
      </IconButton>
    </div>
  )
}
