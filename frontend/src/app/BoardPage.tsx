import { lazy, Suspense, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { ChevronRight, Search as Lens, Share2 } from 'lucide-react'
import type { GetSessionResponse } from '@/gen/mind/v1/workspace_pb'
import type { Item } from '@/gen/mind/v1/board_pb'
import { IconButton, Modal, Panel } from '@/components/kit'
import { PageShimmer, RowShimmers } from '@/components/Shimmer'
import { FailurePage } from './FailurePage'
import { Separator } from '@/components/ui/separator'
import { Button } from '@/components/ui/button'
import { boardApi, refreshBoard } from '@/lib/api'
import { useText } from '@/lib/locale'
import { WorkspaceMenu, AccountMenu } from '@/features/account/WorkspaceMenu'
import { shareBoard } from '@/features/board/projection'
import { useProjectedBoard } from '@/features/board/useChanges'
import { Canvas } from '@/features/board/Canvas'
import { title } from '@/features/board/model'
import { Privacy, Sharing } from '@/features/sharing/Sharing'
import { Search } from '@/features/search/Search'

const Inspector = lazy(() =>
  import('@/features/editor/Inspector').then((module) => ({
    default: module.Inspector,
  })),
)

export function BoardPage({ session }: { session: GetSessionResponse }) {
  const { id } = useParams()
  const [params, setParams] = useSearchParams()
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

  function inspect(id: string) {
    show(undefined)
    setParams({ item: id })
  }

  function closeInspector() {
    setParams({}, { replace: true })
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

  const workspace = session.workspaces.find(
    (space) => space.id === board.workspaceId,
  )
  const current = board.board!

  if (!workspace) return <FailurePage status={404} subject="board" />

  return (
    <>
      <title>{title(current, t)} · MIND</title>
      <Canvas
        board={board}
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
        </div>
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
          <AccountMenu user={session.user!} />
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
          {current.canManage && (
            <Privacy
              item={current}
              workspaceId={workspace.id}
              changed={() => void refreshBoard(boardId)}
            />
          )}
          <Sharing item={current} />
        </Modal>
      )}
      {itemId && (
        <Suspense
          fallback={
            <Panel title={t('Details', 'Сведения')} close={closeInspector}>
              <RowShimmers />
            </Panel>
          }
        >
          <Inspector
            key={itemId}
            id={itemId}
            boardItem={board.items.find((item) => item.id === itemId)}
            boardId={boardId}
            workspaceId={workspace.id}
            editable={board.canEdit}
            close={closeInspector}
            open={open}
          />
        </Suspense>
      )}
    </>
  )
}
