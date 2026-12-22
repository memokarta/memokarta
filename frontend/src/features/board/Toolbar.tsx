import { useRef } from 'react'
import { useReactFlow, useViewport } from '@xyflow/react'
import {
  Check,
  Hand,
  ImagePlus,
  Lasso,
  Maximize,
  Minus,
  MousePointer2,
  Pencil,
  Plus,
  Redo2,
  Undo2,
} from 'lucide-react'
import { IconButton } from '@/components/kit'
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
import { kindName, kinds, type Kind, type Tool } from './model'
import type { useChanges } from './useChanges'

type Props = {
  tool: Tool
  changeTool: (tool: Tool) => void
  add: (kind: Kind) => void
  upload: (files: File[]) => void
  snap: boolean
  setSnap: (value: boolean) => void
}

const shortcuts: Partial<Record<Kind, string>> = {
  note: 'N',
  document: 'D',
  text: 'T',
  board: 'B',
  bookmark: 'L',
  checklist: 'C',
  shape: 'S',
}

export function Toolbar({
  tool,
  changeTool,
  add,
  upload,
  snap,
  setSnap,
}: Props) {
  const t = useText()
  const input = useRef<HTMLInputElement>(null)
  const primary: Kind[] = ['note', 'text', 'document', 'board', 'bookmark']

  return (
    <div
      className="dock float"
      role="toolbar"
      aria-label={t('Board tools', 'Инструменты доски')}
    >
      <input
        type="file"
        hidden
        ref={input}
        multiple
        onChange={(event) => {
          upload(Array.from(event.target.files || []))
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
            onClick={() => add(kind)}
          >
            <Icon />
          </IconButton>
        )
      })}
      <IconButton
        label={t('Upload image or file', 'Загрузить изображение или файл')}
        onClick={() => input.current?.click()}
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
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            size="icon"
            variant="ghost"
            aria-label={t('More tools', 'Ещё инструменты')}
          >
            <Plus />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="end" sideOffset={14}>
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
                className={primary.includes(kind) ? 'mobile-tool' : ''}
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
        </DropdownMenuContent>
      </DropdownMenu>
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
