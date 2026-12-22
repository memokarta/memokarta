import { lazy, Suspense, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { Bot, ChevronRight, Search as Lens, Share2 } from 'lucide-react'
import type { GetSessionResponse } from '@/gen/mind/v1/workspace_pb'
import type { Item } from '@/gen/mind/v1/board_pb'
import { IconButton, Loading, Failure, Modal } from '@/components/kit'
import { Separator } from '@/components/ui/separator'
import { Button } from '@/components/ui/button'
import { boardApi, refreshBoard } from '@/lib/api'
import { useText } from '@/lib/locale'
import { WorkspaceMenu, AccountMenu } from '@/features/account/WorkspaceMenu'
import { Canvas } from '@/features/board/Canvas'
import { title } from '@/features/board/model'
import { Privacy, Sharing } from '@/features/sharing/Sharing'
import { Search } from '@/features/search/Search'

import type { Focus } from '@/features/agents/AgentPanel'

const AgentPanel = lazy(() =>
  import('@/features/agents/AgentPanel').then((module) => ({
    default: module.AgentPanel,
  })),
)
const Inspector = lazy(() =>
  import('@/features/editor/Inspector').then((module) => ({
    default: module.Inspector,
  })),
)

export function BoardPage({ session }: { session: GetSessionResponse }) {
  const { id } = useParams()
  const [params, setParams] = useSearchParams()
  const [dialog, show] = useState<'share' | 'search'>()
  const [focus, request] = useState<Focus>()
  const t = useText()
  const navigate = useNavigate()
  const boardId = id!
  const itemId = params.get('item')
  const query = useQuery({
    queryKey: ['board', boardId],
    queryFn: async () => (await boardApi.getBoard({ id: boardId })).board!,
    staleTime: 0,
  })
  const board = query.data

  function inspect(id: string) {
    show(undefined)
    setParams({ item: id })
  }

  function open(item: Item) {
    if (item.kind === 'board') {
      show(undefined)
      navigate('/b/' + item.id)
    } else {
      inspect(item.id)
    }
  }

  if (query.error) return <Failure error={query.error} />
  if (!board) return <Loading />

  const workspace = session.workspaces.find(
    (space) => space.id === board.workspaceId,
  )
  const current = board.board!

  if (!workspace) return <Failure error={new Error('Workspace unavailable')} />

  return (
    <>
      <title>{title(current, t)} · MIND</title>
      <Canvas
        board={board}
        open={open}
        inspect={inspect}
        search={() => show('search')}
        ask={(places) => request({ places })}
      >
        <div className="float top-left">
          <WorkspaceMenu
            user={session.user!}
            workspace={workspace}
            spaces={session.workspaces}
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
            <IconButton
              label={t('Agents', 'Агенты')}
              onClick={() => request({ places: [] })}
            >
              <Bot />
            </IconButton>
          )}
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
      {focus && board.canEdit && (
        <Suspense fallback={null}>
          <AgentPanel
            focus={focus}
            board={board}
            origin={session.origin}
            close={() => request(undefined)}
          />
        </Suspense>
      )}
      {itemId && (
        <Suspense fallback={null}>
          <Inspector
            key={itemId}
            id={itemId}
            boardId={boardId}
            workspaceId={workspace.id}
            editable={board.canEdit}
            ask={
              itemId === boardId ||
              board.placements.some((p) => p.itemId === itemId)
                ? (excerpt) => {
                    const places = board.placements
                      .filter((p) => p.itemId === itemId)
                      .map((p) => p.id)
                    setParams({}, { replace: true })
                    request({ places, excerpt })
                  }
                : undefined
            }
            close={() => setParams({}, { replace: true })}
            open={open}
          />
        </Suspense>
      )}
    </>
  )
}
