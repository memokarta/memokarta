import { useState } from 'react'
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { ChevronRight, Search as Lens, Share2 } from 'lucide-react'
import type { GetSessionResponse } from '@/gen/mind/v1/workspace_pb'
import type { Item } from '@/gen/mind/v1/board_pb'
import { IconButton, Modal } from '@/components/kit'
import { PageShimmer } from '@/components/Shimmer'
import { FailurePage } from './FailurePage'
import { Separator } from '@/components/ui/separator'
import { Button } from '@/components/ui/button'
import { boardApi, refreshBoard } from '@/lib/api'
import { useText } from '@/lib/locale'
import { usePageTitle } from '@/lib/title'
import { AccountMenu } from '@/features/account/AccountMenu'
import { WorkspaceMenu } from '@/features/account/WorkspaceMenu'
import { itemParams } from '@/features/board/itemLocation'
import { shareBoard } from '@/features/board/projection'
import { useProjectedBoard } from '@/features/board/useChanges'
import { BoardLegend, LegendButton } from '@/features/board/BoardLegend'
import { ViewMenu } from '@/features/board/collection/ViewMenu'
import { Canvas } from '@/features/board/Canvas'
import { title } from '@/features/board/model'
import { ShareAccess } from '@/features/sharing/Sharing'
import { Search } from '@/features/search/Search'
import { Inspector } from '@/features/editor/Inspector'

export function BoardPage({ session }: { session: GetSessionResponse }) {
  const { id } = useParams()
  const [params, setParams] = useSearchParams()
  const [openedAtRoot] = useState(() => !params.size)
  const [legendOpen, showLegend] = useState(false)
  const [dialog, show] = useState<'share' | 'search'>()
  const t = useText()
  const navigate = useNavigate()
  const boardId = id!
  const itemId = params.get('item')
  const query = useQuery({
    queryKey: ['board', boardId],
    structuralSharing: shareBoard,
    meta: { page: true },
    queryFn: async () => (await boardApi.getBoard({ id: boardId })).board!,
    staleTime: 0,
  })
  const board = useProjectedBoard(boardId, query.data)
  const workspace = board
    ? session.workspaces.find((space) => space.id === board.workspaceId)
    : undefined
  const current = board?.board

  usePageTitle(workspace && current ? title(current, t) : undefined)

  function inspect(id: string) {
    show(undefined)

    setParams(itemParams(params, id))
  }

  function closeInspector() {
    setParams(itemParams(params), { replace: true })
  }

  function open(item: Item) {
    if (item.kind === 'board') {
      show(undefined)
      navigate('/b/' + item.id)
    } else {
      inspect(item.id)
    }
  }

  if (!board && query.error) {
    return (
      <FailurePage error={query.error} retry={query.refetch} subject="board" />
    )
  }

  if (!board) return <PageShimmer board />

  if (!workspace || !current) {
    return <FailurePage status={404} subject="board" />
  }

  const settings = current.content!.properties
  const mobile = window.matchMedia('(max-width: 719px)').matches
  const focus = mobile && board.placements.find(
    (place) => !place.tabId && place.itemId === settings.mobile_focus_id,
  )
  const start = focus ? focus.itemId : settings.start_frame_id
  const hasLegend = Boolean(settings.sections_id || settings.legend_id)
  const legend = hasLegend && legendOpen

  if (
    openedAtRoot && !params.size && start &&
    board.items.some((entry) => entry.id === start && entry.kind === 'frame')
  ) {
    const query = new URLSearchParams({ frame: start })
    const tabs = board.items.find((entry) =>
      entry.kind === 'tabs' && entry.content?.rows.some((row) => row.frameId === start),
    )

    if (tabs) query.set('tabs', tabs.id)

    return <Navigate to={'?' + query.toString()} replace />
  }

  return (
    <>
      <Canvas
        board={board}
        legend={legend}
        open={open}
        inspect={inspect}
        search={() => show('search')}
      >
        <div className="float top-left">
          <WorkspaceMenu
            user={session.user!}
            workspace={workspace}
            spaces={session.workspaces}
            origin={session.origin}
          />
          <Separator orientation="vertical" />
          <div className="crumbs">
            {board.ancestors.slice(-2).map((parent) => (
              <span className="contents" key={parent.id}>
                <Link to={'/b/' + parent.id}>{title(parent, t)}</Link>
                <ChevronRight size={13} />
              </span>
            ))}
            <button onClick={() => inspect(boardId)}>
              {title(current, t)}
            </button>
          </div>
          <ViewMenu board={board} />
          {hasLegend && (
            <LegendButton
              open={legend}
              toggle={() => showLegend(!legend)}
            />
          )}
        </div>
        {legend && (
          <BoardLegend board={board} close={() => showLegend(false)} />
        )}
        <div className="float top-right">
          <IconButton
            label={t('Search workspace', 'Поиск в пространстве')}
            shortcut="⌘ K"
            onClick={() => show('search')}
          >
            <Lens />
          </IconButton>
          {board.canEdit && (
            <Button
              aria-label={t('Share', 'Поделиться')}
              onClick={() => show('share')}
            >
              <Share2 />
              <span className="share-text">{t('Share', 'Поделиться')}</span>
            </Button>
          )}
          <AccountMenu user={session.user!} operator={session.operator} />
        </div>
      </Canvas>
      {dialog === 'search' && (
        <Search
          board={board}
          workspaceId={workspace.id}
          open={open}
          close={() => show(undefined)}
        />
      )}
      {dialog === 'share' && (
        <Modal
          title={t('Share board', 'Поделиться доской')}
          close={() => show(undefined)}
        >
          <ShareAccess
            item={current}
            workspaceId={workspace.id}
            changed={() => void refreshBoard(boardId)}
          />
        </Modal>
      )}
      {itemId && (
        <Inspector
          key={itemId}
          initialNotes={params.has('notes')}
          id={itemId}
          boardItem={board.items.find((item) => item.id === itemId)}
          boardId={boardId}
          workspaceId={workspace.id}
          editable={board.canEdit}
          close={closeInspector}
          open={open}
        />
      )}
    </>
  )
}
