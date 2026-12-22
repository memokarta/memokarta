import {
  lazy,
  Suspense,
  useState,
  useEffect,
  useSyncExternalStore,
} from 'react'
import type * as Y from 'yjs'
import { useQuery } from '@tanstack/react-query'
import type { Item } from '@/gen/mind/v1/board_pb'
import { boardApi } from '@/lib/api'
import { useText } from '@/lib/locale'
import { documentFrom, patchText, synchronize, type SyncStatus } from './crdt'

const RichText = lazy(() => import('./RichText'))

function PlainText({
  doc,
  editable,
  checklist,
  finish,
}: {
  doc: Y.Doc
  editable: boolean
  checklist: boolean
  finish?: () => void
}) {
  const t = useText()
  const text = doc.getText('text')
  const value = useSyncExternalStore(
    (notify) => {
      text.observe(notify)

      return () => text.unobserve(notify)
    },
    () => text.toString(),
  )

  return (
    <textarea
      rows={8}
      className="nodrag nowheel nopan"
      autoFocus={!!finish || editable}
      onBlur={finish}
      onKeyDown={(event) => {
        if (!finish || event.nativeEvent.isComposing) return

        event.stopPropagation()

        if (
          event.key === 'Escape' ||
          (event.key === 'Enter' && (event.ctrlKey || event.metaKey))
        ) {
          event.preventDefault()
          finish()
        }
      }}
      placeholder={
        checklist
          ? t('One task per line', 'Каждая задача с новой строки')
          : t('Write here…', 'Напишите здесь…')
      }
      value={value}
      aria-label={t('Card text', 'Текст карточки')}
      readOnly={!editable}
      onChange={(event) => patchText(text, event.target.value)}
    />
  )
}

type Props = {
  item: Item
  workspaceId?: string
  state: Uint8Array
  editable: boolean
  reload: () => void
  finish?: () => void
}

export function Body({
  item,
  workspaceId,
  state,
  editable,
  reload,
  finish,
}: Props) {
  const t = useText()
  const [doc] = useState(() => documentFrom(state))
  const [status, setStatus] = useState<SyncStatus>('saved')

  useEffect(
    () => synchronize(doc, item.id, item.epoch, editable, setStatus),
    [doc, item.id, item.epoch, editable],
  )

  const messages = {
    saved: t('Saved', 'Сохранено'),
    saving: t('Saving…', 'Сохранение…'),
    offline: t('Reconnecting…', 'Восстанавливаем соединение…'),
    replaced: t(
      'A newer version replaced this text. Reload to continue.',
      'Текст заменён. Обновите, чтобы продолжить.',
    ),
    unavailable: t('Editing session ended.', 'Сеанс редактирования завершён.'),
  }
  const enabled = editable && status !== 'replaced' && status !== 'unavailable'

  return (
    <div className="stack gap-2">
      {item.kind === 'document' ? (
        <Suspense fallback={<p>…</p>}>
          <RichText
            doc={doc}
            workspaceId={workspaceId}
            itemId={item.id}
            editable={enabled}
          />
        </Suspense>
      ) : (
        <PlainText
          doc={doc}
          finish={finish}
          editable={enabled}
          checklist={item.kind === 'checklist'}
        />
      )}
      {(!finish || status !== 'saved') && (
        <small className="between">
          <span>{messages[status]}</span>
          {!enabled && editable && (
            <button className="text-primary" onClick={reload}>
              {t('Reload', 'Обновить')}
            </button>
          )}
        </small>
      )}
    </div>
  )
}

export function InlineText({ id, finish }: { id: string; finish: () => void }) {
  const t = useText()
  const query = useQuery({
    queryKey: ['item', id],
    queryFn: () => boardApi.getItem({ id }),
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
  })

  if (query.error)
    return <button onClick={finish}>{t('Close', 'Закрыть')}</button>
  if (!query.data?.item) return <span>…</span>

  return (
    <div className="inline-edit">
      <Body
        item={query.data.item}
        state={query.data.state}
        editable
        reload={() => void query.refetch()}
        finish={finish}
      />
    </div>
  )
}
