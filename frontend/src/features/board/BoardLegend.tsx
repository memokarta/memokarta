import { useEffect } from 'react'
import { useSearchParams } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { useReactFlow } from '@xyflow/react'
import { ChevronRight, LayoutGrid, ListTree, Maximize, X } from 'lucide-react'
import { IconButton } from '@/components/kit'
import { QueryPlaceholder } from '@/components/Shimmer'
import { Button } from '@/components/ui/button'
import type { Board, Item } from '@/gen/mind/v1/board_pb'
import { boardApi } from '@/lib/api'
import { useText } from '@/lib/locale'
import { FieldValues } from './FieldValues'
import { boardFit, title } from './model'

function useReference(board: Board, id?: string) {
  const local = board.items.find((item) => item.id === id)
  const query = useQuery({
    queryKey: ['item', id],
    queryFn: () => boardApi.getItem({ id: id! }),
    enabled: Boolean(id) && !local,
    staleTime: 0,
    gcTime: 0,
  })

  return { item: local ?? query.data?.item, query }
}

export function LegendButton({
  open,
  toggle,
}: {
  open: boolean
  toggle: () => void
}) {
  const t = useText()
  const label = t('Legend', 'Легенда')

  return (
    <Button
      variant="ghost"
      size="sm"
      className="legend-trigger"
      aria-label={label}
      aria-expanded={open}
      aria-controls="board-legend"
      onClick={toggle}
    >
      <ListTree />
      <span>{label}</span>
    </Button>
  )
}

export function frameFit(
  board: Board,
  frame: string,
  legend: boolean,
) {
  const { padding } = boardFit(legend)
  const nodes = board.placements.filter((place) =>
    place.id === frame || place.groupId === frame,
  )

  return {
    nodes,
    includeHiddenNodes: true,
    padding: { ...padding, top: board.items.some((item) => item.kind === 'tabs') ? 138 : 82 },
    maxZoom: 1.5,
  }
}

function sections(item: Item | undefined, t: ReturnType<typeof useText>) {
  if (!item?.content) return []

  if (item.kind === 'list') {
    return [{ title: title(item, t), rows: item.content.rows }]
  }

  return item.content.columns
}

export function BoardLegend({
  board,
  close,
}: {
  board: Board
  close: () => void
}) {
  const t = useText()
  const flow = useReactFlow()
  const [params, setParams] = useSearchParams()
  const current = params.get('frame')
  const settings = board.board!.content!.properties
  const index = useReference(board, settings.sections_id)
  const legend = useReference(board, settings.legend_id)
  const frames = new Set(
    board.items.filter((item) => item.kind === 'frame').map((item) => item.id),
  )
  const groups = sections(index.item, t)
  const overview = settings.start_frame_id

  useEffect(() => {
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      if (document.querySelector('[role=dialog], [role=menu]')) return

      close()
    }

    document.addEventListener('keydown', escape)

    return () => document.removeEventListener('keydown', escape)
  }, [close])

  function show(frame?: string) {
    const compact = window.matchMedia('(max-width: 759px)').matches

    if (compact) close()

    if (frame) {
      const place = board.placements.find((entry) => entry.itemId === frame)

      if (frame === current && place) {
        void flow.fitView({
          ...frameFit(
            board,
            place.id,
            !compact,
          ),
          duration: 280,
        })
      } else {
        setParams({ frame })
      }
    } else {
      setParams({ fit: 'all' })
      void flow.fitView({ ...boardFit(!compact), duration: 280 })
    }
  }

  return (
    <aside
      className="board-legend float"
      id="board-legend"
      aria-label={t('Legend', 'Легенда')}
    >
      <header className="between">
        <h2>{t('Legend', 'Легенда')}</h2>
        <IconButton
          label={t('Close legend', 'Закрыть легенду')}
          onClick={close}
        >
          <X />
        </IconButton>
      </header>
      <div className="legend-shortcuts">
        {overview && frames.has(overview) && (
          <button onClick={() => show(overview)} aria-pressed={current === overview}>
            <LayoutGrid />
            {t('Overview', 'Обзор')}
          </button>
        )}
        <button onClick={() => show()} aria-pressed={!current && params.has('fit')}>
          <Maximize />
          {t('Whole board', 'Весь холст')}
        </button>
      </div>
      {settings.sections_id && (
        <nav className="legend-groups" aria-label={t('Sections', 'Разделы')}>
          {!index.item && <QueryPlaceholder query={index.query} />}
          {groups.map((group, i) => {
            const rows = group.rows.filter((row) =>
              frames.has(row.frameId) && row.frameId !== overview,
            )
            const expanded = rows.some((row) => row.frameId === current)

            if (!rows.length) return null

            return (
              <details key={i} open={expanded || i === 0}>
                <summary>
                  <ChevronRight />
                  <span>{group.title || t('Sections', 'Разделы')}</span>
                  <small>{rows.length}</small>
                </summary>
                {rows.map((entry, index) => (
                  <button
                    key={index}
                    aria-current={current === entry.frameId ? 'location' : undefined}
                    onClick={() => show(entry.frameId)}
                  >
                    {entry.label}
                  </button>
                ))}
              </details>
            )
          })}
        </nav>
      )}
      {settings.legend_id && (
        <div className="legend-key">
          {legend.item?.content ? (
            <FieldValues content={legend.item.content} />
          ) : (
            <QueryPlaceholder query={legend.query} />
          )}
        </div>
      )}
    </aside>
  )
}
