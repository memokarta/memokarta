import { lazy, Suspense, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router'
import { ArrowUpRight, ChevronRight, History } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Panel } from '@/components/kit'
import type { Item } from '@/gen/mind/v1/board_pb'
import { boardApi, fileUrl, refreshBoard } from '@/lib/api'
import { describe } from '@/lib/notice'
import { useText } from '@/lib/locale'
import { title } from '../board/model'
import { Privacy, Sharing } from '../sharing/Sharing'
import { Collection } from './Collection'
import { Body } from './Body'
import { Backlinks, Details, RevisionList } from './ItemPanels'
import './editor.css'

const DocumentEditor = lazy(() => import('./DocumentEditor'))

export type InspectorProps = {
  id: string
  boardItem?: Item
  boardId: string
  workspaceId: string
  editable: boolean
  close: () => void
  open: (item: Item) => void
}

export function Inspector(props: InspectorProps) {
  const { id, boardId, workspaceId, editable, close, open } = props
  const t = useText()
  const navigate = useNavigate()
  const [history, setHistory] = useState(false)
  const [generation, setGeneration] = useState(0)
  const query = useQuery({
    queryKey: ['item', id],
    queryFn: () => boardApi.getItem({ id }),
    staleTime: 0,
  })
  const item = query.error ? undefined : query.data?.item
  const collection = item?.kind === 'collection'

  function refresh() {
    void query.refetch().then(() => setGeneration((value) => value + 1))
    void refreshBoard(boardId)
  }

  if (query.isPending && props.boardItem?.kind === 'document') return null

  if (item?.kind === 'document') {
    return (
      <Suspense fallback={null}>
        <DocumentEditor
          {...props}
          key={item.epoch}
          item={item}
          detailsKey={generation}
          state={query.data!.state}
          backlinks={query.data!.backlinks}
          refresh={refresh}
        />
      </Suspense>
    )
  }

  return (
    <Panel
      title={item ? title(item, t) : t('Details', 'Сведения')}
      close={close}
      className={collection ? 'edit-collection' : ''}
    >
      {query.error ? (
        <p>{describe(query.error, t)}</p>
      ) : (
        item && (
          <>
            {item.kind === 'image' && (
              <img
                className="inspector-image"
                src={fileUrl(item.assetId)}
                alt={title(item, t)}
              />
            )}
            {item.assetId && (
              <a
                href={fileUrl(item.assetId)}
                download={item.content!.title}
                className="row text-primary"
              >
                {t('Download', 'Скачать')}
                <ArrowUpRight size={16} />
              </a>
            )}
            {item.kind === 'board' && id !== boardId && (
              <Button onClick={() => navigate('/b/' + id)}>
                {t('Open board', 'Открыть доску')}
                <ChevronRight />
              </Button>
            )}
            {['note', 'text', 'record', 'checklist'].includes(item.kind) && (
              <Body
                key={generation}
                item={item}
                state={query.data!.state}
                editable={editable}
                reload={refresh}
              />
            )}
            {item.kind === 'collection' && (
              <Collection
                item={item}
                workspaceId={workspaceId}
                editable={editable}
                open={open}
              />
            )}
            <details
              open={
                !collection &&
                !['note', 'text', 'checklist'].includes(item.kind)
              }
            >
              <summary className="p-2 font-medium">
                {t('Card details', 'Сведения о карточке')}
              </summary>
              <div className="pt-4">
                <Details
                  key={generation}
                  item={item}
                  refresh={refresh}
                  editable={editable}
                />
              </div>
            </details>
            {query.data!.backlinks.length > 0 && (
              <>
                <hr className="rule" />
                <Backlinks references={query.data!.backlinks} open={open} />
              </>
            )}
            <hr className="rule" />
            {editable && (item.canManage || item.kind === 'board') && (
              <details>
                <summary className="p-2 font-medium">
                  {t('Sharing and access', 'Доступ и ссылки')}
                </summary>
                <div className="stack mt-3">
                  {item.canManage && (
                    <Privacy
                      item={item}
                      workspaceId={workspaceId}
                      changed={refresh}
                    />
                  )}
                  {item.kind === 'board' && <Sharing item={item} />}
                </div>
              </details>
            )}
            <Button variant="outline" onClick={() => setHistory(!history)}>
              <History />
              {t('Version history', 'История версий')}
            </Button>
            {history && (
              <RevisionList id={id} editable={editable} refresh={refresh} />
            )}
          </>
        )
      )}
    </Panel>
  )
}
