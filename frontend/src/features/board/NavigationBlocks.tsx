import {
  createContext,
  useContext,
  useEffect,
  useEffectEvent,
  useRef,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import { Link, useParams, useSearchParams } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { useReactFlow, useViewportStore } from '@xyflow/react'
import { ArrowUpRight, ChevronRight, Frame, Link2 } from 'lucide-react'
import { ContentLink } from '@/components/ContentLink'
import type { Board, BlockRow, Item } from '@/gen/mind/v1/board_pb'
import { boardApi } from '@/lib/api'
import { useText } from '@/lib/locale'
import { frameFit } from './BoardLegend'
import { boardFit, title } from './model'
import { useItemHref } from './itemLocation'
import { sourceUrl } from './blocks'
import './navigation-blocks.css'

type Props = { item: Item; shared?: boolean }

const PinnedTabs = createContext<string | undefined>(undefined)

function destination(row: BlockRow, tabs?: Item) {
  const params = new URLSearchParams()

  if (tabs) params.set('tabs', tabs.id)
  if (row.frameId) params.set('frame', row.frameId)

  const boardId = row.boardId || (row.frameId && tabs?.parent)
  const path = boardId ? '/b/' + encodeURIComponent(boardId) : ''

  return path + (params.size ? '?' + params.toString() : '')
}

function Rows({ rows, shared }: { rows: BlockRow[]; shared?: boolean }) {
  const itemHref = useItemHref()

  return (
    <ul className="block-rows" onClick={(event) => {
      if ((event.target as Element).closest('a')) event.stopPropagation()
    }}>
      {rows.map((entry, index) => {
        const url = sourceUrl(entry.url)
        const label = <span className="truncate">{entry.label}</span>
        const to = !shared && (entry.itemId ? itemHref(entry.itemId) : destination(entry))

        return (
          <li key={index} title={entry.label}>
            {url ? (
              <ContentLink
                href={url}
                draggable={false}
                className="nodrag"
              >
                <Link2 size={14} />
                {label}
                <ArrowUpRight size={14} />
              </ContentLink>
            ) : to ? (
              <Link to={to} className="nodrag" draggable={false}>
                {entry.frameId && <Frame size={14} />}
                {label}
                <ChevronRight className="ml-auto" size={15} />
              </Link>
            ) : (
              <div>{label}</div>
            )}
          </li>
        )
      })}
    </ul>
  )
}

export function Lists({ item, shared }: Props) {
  const t = useText()
  const { columns, rows, title: name } = item.content!
  const groups = columns.length ? columns : [{ title: name, rows }]

  return (
    <div className="list-block nowheel">
      {columns.length > 0 && name && <h3 className="truncate">{name}</h3>}
      <div
        className="list-columns"
        style={{ gridTemplateColumns: 'repeat(' + groups.length + ', minmax(0, 1fr))' }}
      >
        {groups.map((column, index) => (
          <section key={index}>
            <h3>
              <span className="truncate">
                {column.title || (columns.length
                  ? t('Column', 'Колонка') + ' ' + (index + 1)
                  : t('List', 'Список'))}
              </span>
              <small>{column.rows.length}</small>
            </h3>
            <Rows rows={column.rows} shared={shared} />
          </section>
        ))}
      </div>
    </div>
  )
}

function moveFocus(event: KeyboardEvent<HTMLElement>) {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return

  const links = Array.from(event.currentTarget.querySelectorAll('a'))
  const from = links.indexOf(event.target as HTMLAnchorElement)

  if (from < 0) return

  event.stopPropagation()
  event.preventDefault()

  const step = event.key === 'ArrowLeft' ? -1 : 1
  const to = event.key === 'Home'
    ? 0
    : event.key === 'End'
      ? links.length - 1
      : (from + step + links.length) % links.length

  links[to].focus()
}

export function Tabs({ item, shared }: Props) {
  const t = useText()
  const { id } = useParams()
  const [params] = useSearchParams()
  const frame = params.get('frame')
  const pinned = useContext(PinnedTabs) === item.id
  const rows = item.content!.rows
  const nav = useRef<HTMLElement>(null)
  const flow = useReactFlow()
  const current = frame && rows.some((row) => row.frameId === frame)
    ? frame
    : id

  useEffect(() => {
    const rail = nav.current
    const active = rail?.querySelector<HTMLElement>('[aria-current]')

    if (rail && active) {
      rail.scrollLeft = active.offsetLeft - (rail.clientWidth - active.offsetWidth) / 2
    }
  }, [current, rows])

  return (
    <nav
      ref={nav}
      aria-label={title(item, t)}
      inert={pinned}
      aria-hidden={pinned}
      className="block-tabs nowheel"
      onKeyDown={moveFocus}
      onClick={(event) => event.stopPropagation()}
    >
      {rows.map((row, index) => shared || pinned ? (
        <span key={index}>{row.label}</span>
      ) : (
        <Link
          key={index}
          className="nodrag"
          to={destination(row, item)}
          draggable={false}
          aria-current={(row.boardId || row.frameId) === current ? 'page' : undefined}
          onClick={(event) => {
            if (row.boardId === id && !event.metaKey && !event.ctrlKey) {
              void flow.fitView({ ...boardFit(), duration: 260 })
            }
          }}
        >
          {row.label}
        </Link>
      ))}
    </nav>
  )
}

// Keep the chosen strip reachable when the viewport is focused on a frame
// or a destination board has no placement for it.
export function ViewNavigation({
  board,
  shared,
  legend,
  children,
}: {
  board: Board
  shared: boolean
  legend: boolean
  children: ReactNode
}) {
  const flow = useReactFlow()
  const [params] = useSearchParams()
  const frame = params.get('frame')
  const requested = shared ? null : params.get('tabs')
  const bar = board.items.find((item) =>
    item.kind === 'tabs' && (requested ? item.id === requested : item.content!.rows.length),
  )
  const target = board.placements.find((place) => place.itemId === frame)
  const place = bar && board.placements.find((entry) => entry.itemId === bar.id)
  const narrow = useViewportStore((state) => state.width > 0 && state.width < 720)
  const outside = useViewportStore(({ transform: [x, y, zoom], width, height }) =>
    Boolean(place && (
      (place.y + place.height) * zoom + y < 0 ||
      place.y * zoom + y > height ||
      (place.x + place.width) * zoom + x < 0 ||
      place.x * zoom + x > width
    )),
  )
  const fallback = useQuery({
    queryKey: ['item', requested],
    queryFn: () => boardApi.getItem({ id: requested! }),
    enabled: !!requested && !bar,
    staleTime: 0,
  })
  const tabs = bar ?? (requested ? fallback.data?.item : undefined)
  const framePlace = board.items.some((entry) =>
    entry.id === frame && entry.kind === 'frame',
  ) ? target?.id : undefined

  const focusFrame = useEffectEvent((id: string) => {
    void flow.fitView({
      ...frameFit(
        board,
        id,
        legend,
      ),
      duration: 280,
    })
  })

  useEffect(() => {
    if (framePlace && flow.viewportInitialized) focusFrame(framePlace)
  }, [framePlace, flow.viewportInitialized])

  const pinned = !shared && tabs?.kind === 'tabs' && tabs.content!.rows.length &&
    (!bar || narrow || (requested && outside)) ? tabs : undefined

  return (
    <>
      <PinnedTabs value={pinned?.id}>{children}</PinnedTabs>
      {pinned && (
        <div className="floating-tabs float">
          <Tabs item={pinned} />
        </div>
      )}
    </>
  )
}
