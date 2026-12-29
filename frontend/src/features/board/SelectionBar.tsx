import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useReactFlow, useViewport } from '@xyflow/react'
import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalSpaceAround,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalSpaceAround,
  Archive,
  BringToFront,
  Check,
  ChevronRight,
  Copy,
  CopyPlus,
  Ellipsis,
  ExternalLink,
  FileText,
  FoldVertical,
  Frame,
  Hash,
  Image,
  ImageDown,
  Maximize2,
  Network,
  Palette,
  PencilLine,
  SendToBack,
  SlidersHorizontal,
  Table2,
  Trash2,
  Ungroup,
  Waypoints,
} from 'lucide-react'
import type { Board, Connection, Item } from '@/gen/mind/v1/board_pb'
import { IconButton, shortcutLabel } from '@/components/kit'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Separator } from '@/components/ui/separator'
import { useText } from '@/lib/locale'
import { isPreviewableMedia } from '@/lib/media'
import { displayOf } from './blocks'
import { boardFit, colors, inlineField, kinds, type Kind } from './model'
import { isColorable, supportsAutoHeight } from './selection'
import { computeSelectionBarPosition } from './selectionPosition'
import { MoveToTab } from './TabView'
import type { CanvasNode, useCanvas } from './useCanvas'

type Props = {
  board: Board
  canvas: ReturnType<typeof useCanvas>
  legend: boolean
  open: (item: Item) => void
  inspect: (id: string) => void
  preview: (id: string) => void
  editEdge: (edge: Connection) => void
}

export function SelectionBar({
  board,
  canvas,
  legend,
  open,
  inspect,
  preview,
  editEdge,
}: Props) {
  const t = useText()
  const flow = useReactFlow<CanvasNode>()
  const viewport = useViewport()
  const barRef = useRef<HTMLDivElement>(null)
  const [colorOpen, setColorOpen] = useState(false)
  const [barSize, setBarSize] = useState({ width: 320, height: 46 })
  const [windowSize, setWindowSize] = useState(() => ({
    width: typeof window === 'undefined' ? 1280 : window.innerWidth,
    height: typeof window === 'undefined' ? 800 : window.innerHeight,
  }))
  const { selected, items, lines, moving, places } = canvas
  const editable = board.canEdit

  useEffect(() => {
    function onResize() {
      setWindowSize({ width: window.innerWidth, height: window.innerHeight })
    }

    window.addEventListener('resize', onResize)

    return () => window.removeEventListener('resize', onResize)
  }, [])

  useLayoutEffect(() => {
    const el = barRef.current

    if (!el) return

    function measure() {
      if (!el) return
      const rect = el.getBoundingClientRect()

      if (rect.width > 0 && rect.height > 0) {
        setBarSize((prev) =>
          Math.abs(prev.width - rect.width) < 1 &&
          Math.abs(prev.height - rect.height) < 1
            ? prev
            : { width: rect.width, height: rect.height },
        )
      }
    }

    measure()

    if (typeof ResizeObserver === 'undefined') return

    const observer = new ResizeObserver(measure)

    observer.observe(el)

    return () => observer.disconnect()
  }, [selected.length, lines.length])

  const anchored = useMemo(() => {
    if (windowSize.width <= 700) return undefined

    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity

    if (selected.length > 0) {
      for (const place of selected) {
        const delta = moving[place.id]
        const x = delta?.x ?? place.x
        const y = delta?.y ?? place.y
        const width = delta?.width ?? place.width
        const height = delta?.height ?? place.height

        minX = Math.min(minX, x)
        minY = Math.min(minY, y)
        maxX = Math.max(maxX, x + width)
        maxY = Math.max(maxY, y + height)
      }
    } else if (lines.length > 0) {
      const selectedLines = new Set(lines)

      for (const conn of board.connections) {
        if (!selectedLines.has(conn.id)) continue

        for (const id of [conn.source, conn.target]) {
          const place = places.get(id)

          if (!place) continue

          const cx = place.x + place.width / 2
          const cy = place.y + place.height / 2

          minX = Math.min(minX, cx)
          minY = Math.min(minY, cy)
          maxX = Math.max(maxX, cx)
          maxY = Math.max(maxY, cy)
        }
      }
    }

    if (!Number.isFinite(minX)) return undefined

    return computeSelectionBarPosition({
      rect: {
        left: minX * viewport.zoom + viewport.x,
        top: minY * viewport.zoom + viewport.y,
        right: maxX * viewport.zoom + viewport.x,
        bottom: maxY * viewport.zoom + viewport.y,
      },
      barWidth: barSize.width,
      barHeight: barSize.height,
      viewportWidth: windowSize.width,
      viewportHeight: windowSize.height,
      safeBottom: editable ? 96 : 24,
      // Keep parent frame / tab-view headers unobstructed when selecting grouped cards.
      preferBelow: selected.some((place) => Boolean(place.groupId)),
    })
  }, [
    windowSize.width,
    windowSize.height,
    selected,
    moving,
    lines,
    board.connections,
    places,
    viewport.zoom,
    viewport.x,
    viewport.y,
    barSize.width,
    barSize.height,
    editable,
  ])
  const menuSide = anchored?.menuSide ?? 'top'
  const first =
    selected.length === 1 ? items.get(selected[0].itemId) : undefined
  const container =
    selected[0]?.tabId &&
    selected.every((place) => place.groupId === selected[0].groupId)
      ? canvas.places.get(selected[0].groupId)
      : undefined
  const colorable = selected
    .map((place) => items.get(place.itemId))
    .filter((item): item is Item => isColorable(item))
  const activeColors = new Set(
    colorable.map(
      (item) =>
        item.content?.color ||
        (displayOf(item) ? 'paper' : kinds[item.kind as Kind].color),
    ),
  )
  const uniformColor = activeColors.size === 1 ? [...activeColors][0] : undefined
  const autoHeightTargets = selected.filter((place) =>
    supportsAutoHeight(items.get(place.itemId)),
  )
  const allAutoHeight =
    autoHeightTargets.length > 0 &&
    autoHeightTargets.every((place) => place.autoHeight)
  const hasUnsaved = selected.some((place) => !items.get(place.itemId)?.version)
  const canReorder = editable && canvas.view.placements.length > selected.length
  const swatchNames = {
    paper: t('Paper', 'Бумага'),
    lemon: t('Lemon', 'Лимонный'),
    sky: t('Sky', 'Голубой'),
    lime: t('Lime', 'Салатовый'),
    coral: t('Coral', 'Коралловый'),
    rose: t('Rose', 'Розовый'),
    ink: t('Ink', 'Чернильный'),
  }

  return (
    <div
      ref={barRef}
      className="selection-bar float"
      role="toolbar"
      aria-label={t('Selection actions', 'Действия с выбранным')}
      data-anchored={anchored ? 'true' : undefined}
      style={
        anchored
          ? {
              left: `${Math.round(anchored.left)}px`,
              top: `${Math.round(anchored.top)}px`,
              bottom: 'auto',
            }
          : undefined
      }
    >
      {selected.length > 1 && (
        <span className="px-2 tabular-nums">{selected.length}</span>
      )}
      {first && first.version > 0 && (
        <>
          {first.kind === 'board' && (
            <Button variant="ghost" onClick={() => open(first)}>
              <Archive />
              {t('Open', 'Открыть')}
              <ChevronRight />
            </Button>
          )}
          {isPreviewableMedia(first) && (
            <IconButton
              label={t('Preview', 'Просмотр')}
              shortcut="Space"
              onClick={() => preview(first.id)}
            >
              <Maximize2 />
            </IconButton>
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
          {editable && supportsAutoHeight(first) && (
            <IconButton
              className="selection-desktop"
              label={t('Fit content', 'Высота по содержимому')}
              aria-pressed={selected[0].autoHeight}
              onClick={canvas.toggleAutoHeight}
            >
              <FoldVertical />
            </IconButton>
          )}
          {editable && ['note', 'record'].includes(first.kind) && (
            <IconButton
              className="selection-desktop"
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
      {editable && colorable.length > 0 && (
        <DropdownMenu open={colorOpen} onOpenChange={setColorOpen} modal={false}>
          <DropdownMenuTrigger asChild>
            <IconButton label={t('Card color', 'Цвет карточки')}>
              <Palette />
            </IconButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            className="selection-menu selection-color-menu"
            side={menuSide}
            sideOffset={10}
            onCloseAutoFocus={(event) => event.preventDefault()}
          >
            <div
              className="selection-swatches"
              role="group"
              aria-label={t('Card color', 'Цвет карточки')}
            >
              {colors.map((color) => (
                <button
                  key={color}
                  type="button"
                  data-color={color}
                  className="selection-swatch"
                  aria-label={swatchNames[color]}
                  aria-pressed={uniformColor === color}
                  onClick={() => {
                    canvas.recolor(color)
                    setColorOpen(false)
                  }}
                >
                  {uniformColor === color && (
                    <Check size={14} strokeWidth={2.6} />
                  )}
                </button>
              ))}
            </div>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {editable && selected.length > 1 && (
        <>
          <IconButton
            label={t('Group in a frame', 'Объединить в рамку')}
            onClick={canvas.group}
          >
            <Frame />
          </IconButton>
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <IconButton
                label={t('Align and distribute', 'Выровнять и распределить')}
              >
                <AlignStartVertical />
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              className="selection-menu"
              side={menuSide}
              sideOffset={10}
              onCloseAutoFocus={(event) => event.preventDefault()}
            >
              <DropdownMenuItem onSelect={() => canvas.align('left')}>
                <AlignStartVertical />
                {t('Align left', 'Выровнять слева')}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => canvas.align('center')}>
                <AlignCenterVertical />
                {t('Align center', 'Выровнять по центру')}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => canvas.align('right')}>
                <AlignEndVertical />
                {t('Align right', 'Выровнять справа')}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => canvas.align('top')}>
                <AlignStartHorizontal />
                {t('Align top', 'Выровнять сверху')}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => canvas.align('middle')}>
                <AlignCenterHorizontal />
                {t('Align middle', 'Выровнять по вертикали')}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => canvas.align('bottom')}>
                <AlignEndHorizontal />
                {t('Align bottom', 'Выровнять снизу')}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                disabled={selected.length < 3}
                onSelect={() => canvas.distribute('horizontal')}
              >
                <AlignHorizontalSpaceAround />
                {t('Distribute horizontally', 'Распределить по горизонтали')}
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={selected.length < 3}
                onSelect={() => canvas.distribute('vertical')}
              >
                <AlignVerticalSpaceAround />
                {t('Distribute vertically', 'Распределить по вертикали')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <IconButton
            label={t('Auto layout selection', 'Упорядочить выбранное')}
            onClick={canvas.layout}
          >
            <Network />
          </IconButton>
        </>
      )}
      {lines.length === 1 && editable && (
        <IconButton
          label={t('Edit connection', 'Изменить связь')}
          onClick={() => {
            const match = board.connections.find(
              (line) => line.id === lines[0],
            )

            if (match) editEdge(match)
          }}
        >
          <PencilLine />
        </IconButton>
      )}
      {selected.length > 0 && (
        <>
          <Separator orientation="vertical" className="selection-desktop" />
          <IconButton
            className="selection-desktop"
            label={
              selected.length === 1
                ? t('Copy ID', 'Скопировать ID')
                : t('Copy IDs', 'Скопировать ID')
            }
            onClick={() => void canvas.copyIds()}
          >
            <Hash />
          </IconButton>
          <IconButton
            className="selection-desktop"
            label={t('Copy as PNG', 'Скопировать как PNG')}
            shortcut="⇧ ⌘ C"
            disabled={canvas.exporting || hasUnsaved}
            aria-busy={canvas.exporting}
            onClick={() => void canvas.copyPng()}
          >
            <Image />
          </IconButton>
          <IconButton
            className="selection-desktop"
            label={t('Save as PNG', 'Сохранить как PNG')}
            disabled={canvas.exporting || hasUnsaved}
            aria-busy={canvas.exporting}
            onClick={() => void canvas.savePng()}
          >
            <ImageDown />
          </IconButton>
          <Separator orientation="vertical" className="selection-desktop" />
        </>
      )}
      {editable && canvas.canCollect && (
        <IconButton
          className="selection-desktop"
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
        <>
          <IconButton
            className="selection-desktop"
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
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <IconButton label={t('More actions', 'Ещё действия')}>
                <Ellipsis />
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              className="selection-menu"
              side={menuSide}
              align="end"
              sideOffset={10}
              onCloseAutoFocus={(event) => event.preventDefault()}
            >
              <DropdownMenuItem
                className="selection-mobile-item"
                onSelect={() =>
                  void flow.fitView({
                    nodes: selected,
                    includeHiddenNodes: true,
                    padding: { ...boardFit(legend).padding, bottom: 120 },
                    maxZoom: 1.6,
                    duration: 260,
                  })
                }
              >
                <Maximize2 />
                {t('Zoom to selection', 'Приблизить выбранное')}
              </DropdownMenuItem>
              <DropdownMenuItem
                className="selection-mobile-item"
                onSelect={() => void canvas.copyIds()}
              >
                <Hash />
                {selected.length === 1
                  ? t('Copy ID', 'Скопировать ID')
                  : t('Copy IDs', 'Скопировать ID')}
              </DropdownMenuItem>
              <DropdownMenuItem
                className="selection-mobile-item"
                disabled={canvas.exporting || hasUnsaved}
                onSelect={() => void canvas.copyPng()}
              >
                <Image />
                {t('Copy as PNG', 'Скопировать как PNG')}
              </DropdownMenuItem>
              <DropdownMenuItem
                className="selection-mobile-item"
                disabled={canvas.exporting || hasUnsaved}
                onSelect={() => void canvas.savePng()}
              >
                <ImageDown />
                {t('Save as PNG', 'Сохранить как PNG')}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void canvas.copyMarkdown()}>
                <FileText />
                {t('Copy as Markdown', 'Скопировать как Markdown')}
              </DropdownMenuItem>
              {canvas.hasConnected && (
                <DropdownMenuItem onSelect={canvas.selectConnected}>
                  <Waypoints />
                  {t('Select connected', 'Выбрать связанные')}
                </DropdownMenuItem>
              )}
              {editable && (
                <>
                  <DropdownMenuSeparator />
                  {first && first.version > 0 && ['note', 'record'].includes(first.kind) && (
                    <DropdownMenuItem
                      className="selection-mobile-item"
                      onSelect={() => canvas.snapshot(selected[0])}
                    >
                      <CopyPlus />
                      {t('Create snapshot', 'Создать снимок карточки')}
                    </DropdownMenuItem>
                  )}
                  {canvas.canCollect && (
                    <DropdownMenuItem
                      className="selection-mobile-item"
                      onSelect={canvas.collect}
                    >
                      <Table2 />
                      {t(
                        'Create collection from selection',
                        'Создать коллекцию из выбранного',
                      )}
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem onSelect={canvas.duplicate}>
                    <Copy />
                    {t('Duplicate', 'Дублировать')}
                    <kbd className="ml-auto">{shortcutLabel('⌘ D')}</kbd>
                  </DropdownMenuItem>
                  {autoHeightTargets.length > 0 && (
                    <DropdownMenuItem
                      className={selected.length === 1 ? 'selection-mobile-item' : undefined}
                      onSelect={canvas.toggleAutoHeight}
                    >
                      <FoldVertical />
                      {allAutoHeight
                        ? t('Fixed height', 'Фиксированная высота')
                        : t('Fit content', 'Высота по содержимому')}
                    </DropdownMenuItem>
                  )}
                  {canReorder && (
                    <>
                      <DropdownMenuItem onSelect={() => canvas.order('front')}>
                        <BringToFront />
                        {t('Bring to front', 'На передний план')}
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => canvas.order('back')}>
                        <SendToBack />
                        {t('Send to back', 'На задний план')}
                      </DropdownMenuItem>
                    </>
                  )}
                  {canvas.canDetach && (
                    <DropdownMenuItem onSelect={canvas.detach}>
                      <Ungroup />
                      {canvas.detachesFrame
                        ? t('Ungroup frame', 'Разгруппировать рамку')
                        : t('Remove from frame', 'Вынести из рамки')}
                    </DropdownMenuItem>
                  )}
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </>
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
  )
}
