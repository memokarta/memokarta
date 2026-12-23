import {
  useImperativeHandle,
  useRef,
  useState,
  useEffect,
  useSyncExternalStore,
  type Ref,
} from 'react'
import { createPortal } from 'react-dom'
import type * as Y from 'yjs'
import { useQuery } from '@tanstack/react-query'
import { CodeXml, Eye, FileDiff, Pencil } from 'lucide-react'
import type { Item } from '@/gen/mind/v1/board_pb'
import { Button } from '@/components/ui/button'
import { Shimmer } from '@/components/Shimmer'
import { boardApi } from '@/lib/api'
import { ActionSnackbar } from '@/lib/notice'
import { useOfflineWarning } from '@/lib/live'
import { useText } from '@/lib/locale'
import { CardText } from './CardText'
import { hasCardMarkdown } from './markdown'
import { NotedText } from './LineNotes'
import { documentFrom, patchText, synchronize, type SyncStatus } from './crdt'

export function PlainText({
  inputRef,
  focusOnOpen = true,
  doc,
  editable,
  checklist,
  finish,
}: {
  inputRef?: Ref<HTMLTextAreaElement>
  focusOnOpen?: boolean
  doc: Y.Doc
  editable: boolean
  checklist: boolean
  finish?: () => void
}) {
  const t = useText()
  const [caret, setCaret] = useState(1)
  const text = doc.getText('text')
  const value = useSyncExternalStore(
    (notify) => {
      text.observe(notify)

      return () => text.unobserve(notify)
    },
    () => text.toString(),
  )

  const input = (
    <textarea
      ref={inputRef}
      rows={8}
      className="nodrag nowheel nopan"
      autoFocus={focusOnOpen && (!!finish || editable)}
      onBlur={finish}
      onSelect={finish ? undefined : (event) => {
        const { selectionStart, value } = event.currentTarget

        setCaret(value.slice(0, selectionStart).split('\n').length)
      }}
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
        !editable
          ? t('No text yet.', 'Текста пока нет.')
          : checklist
            ? t('One task per line', 'Каждая задача с новой строки')
            : t('Write here…', 'Напишите здесь…')
      }
      value={value}
      aria-label={t('Card text', 'Текст карточки')}
      readOnly={!editable}
      onChange={(event) => patchText(text, event.target.value)}
    />
  )

  return finish ? input : (
    <NotedText value={value} caret={caret}>{input}</NotedText>
  )
}

export function CardBody({
  doc,
  editable,
  checklist,
  focusOnOpen = true,
  focusRef,
}: {
  doc: Y.Doc
  editable: boolean
  checklist: boolean
  focusOnOpen?: boolean
  focusRef?: Ref<() => void>
}) {
  const t = useText()
  const textarea = useRef<HTMLTextAreaElement>(null)
  const text = doc.getText('text')
  const value = useSyncExternalStore(
    (notify) => {
      text.observe(notify)

      return () => text.unobserve(notify)
    },
    () => text.toString(),
  )
  const supportsBlocks = !checklist
  const formatted = supportsBlocks && hasCardMarkdown(value)
  const [editing, setEditing] = useState(
    () => editable && (!supportsBlocks || !hasCardMarkdown(text.toString())),
  )
  const isEditing = editable && (editing || !supportsBlocks)

  useImperativeHandle(
    focusRef,
    () => () => {
      if (editable) {
        setEditing(true)
        requestAnimationFrame(() => textarea.current?.focus())
      }
    },
    [editable],
  )

  function insertFence(kind: 'code' | 'diff') {
    const element = textarea.current
    const start = element?.selectionStart ?? value.length
    const end = element?.selectionEnd ?? value.length
    const selected = value.slice(start, end)
    const leading = start > 0 && value[start - 1] !== '\n' ? '\n\n' : ''
    const trailing = end < value.length && value[end] !== '\n' ? '\n\n' : ''
    const body =
      kind === 'diff'
        ? selected
          ? selected
              .split('\n')
              .map((line) => '-' + line)
              .join('\n') + '\n+'
          : '-\n+'
        : selected
    const header = kind === 'diff' ? '```diff' : '```'
    const snippet = `${leading}${header}\n${body}\n\`\`\`${trailing}`
    const next = value.slice(0, start) + snippet + value.slice(end)
    const caretPos =
      kind === 'diff'
        ? start + leading.length + header.length + 1 + (selected ? body.length : 1)
        : start + leading.length + header.length

    patchText(text, next)
    requestAnimationFrame(() => {
      if (!textarea.current) return
      textarea.current.focus()
      textarea.current.setSelectionRange(caretPos, caretPos)
    })
  }

  if (!supportsBlocks) {
    return (
      <PlainText
        inputRef={textarea}
        focusOnOpen={focusOnOpen}
        doc={doc}
        editable={editable}
        checklist
      />
    )
  }

  return (
    <div className="card-body">
      {editable && (
        <div
          className="card-text-bar"
          role="group"
          aria-label={t('Formatting tools', 'Инструменты форматирования')}
        >
          {isEditing ? (
            <>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => insertFence('code')}
              >
                <CodeXml />
                {t('Code block', 'Блок кода')}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => insertFence('diff')}
              >
                <FileDiff />
                {t('Diff', 'Сравнение')}
              </Button>
              {formatted && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="ml-auto"
                  onClick={() => setEditing(false)}
                >
                  <Eye />
                  {t('Preview', 'Просмотр')}
                </Button>
              )}
            </>
          ) : (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="ml-auto"
              onClick={() => {
                setEditing(true)
                requestAnimationFrame(() => textarea.current?.focus())
              }}
            >
              <Pencil />
              {t('Edit', 'Редактировать')}
            </Button>
          )}
        </div>
      )}
      {isEditing ? (
        <PlainText
          inputRef={textarea}
          focusOnOpen={focusOnOpen && !formatted}
          doc={doc}
          editable={editable}
          checklist={false}
        />
      ) : formatted ? (
        <CardText
          value={value}
          onEdit={
            editable
              ? () => {
                  setEditing(true)
                  requestAnimationFrame(() => textarea.current?.focus())
                }
              : undefined
          }
        />
      ) : (
        <PlainText
          inputRef={textarea}
          focusOnOpen={false}
          doc={doc}
          editable={false}
          checklist={false}
        />
      )}
    </div>
  )
}

type Props = {
  item: Item
  state: Uint8Array
  editable: boolean
  reload: () => void
  finish: () => void
}

export function useLiveText({
  item,
  state,
  editable,
}: Pick<Props, 'item' | 'state' | 'editable'>) {
  const t = useText()
  const [doc] = useState(() => documentFrom(state))
  const [status, setStatus] = useState<SyncStatus>('saved')

  useOfflineWarning(status === 'offline')

  useEffect(
    () =>
      synchronize(
        doc,
        item.id,
        item.epoch,
        editable,
        setStatus,
      ),
    [doc, item.id, item.epoch, editable],
  )

  const message =
    status === 'replaced'
      ? t(
          'A newer version replaced this text. Reload to continue.',
          'Текст заменён. Обновите, чтобы продолжить.',
        )
      : status === 'unavailable'
        ? t('Editing session ended.', 'Сеанс редактирования завершён.')
        : undefined

  return { doc, status, message, enabled: editable && !message }
}

function InlineBody({ item, state, editable, reload, finish }: Props) {
  const t = useText()
  const { doc, status, message, enabled } = useLiveText({
    item,
    state,
    editable,
  })

  return (
    <div className="stack gap-2">
      <PlainText
        doc={doc}
        finish={message ? undefined : finish}
        editable={enabled}
        checklist={item.kind === 'checklist'}
      />
      {status === 'saving' && <Shimmer className="h-1 w-12" />}
      {message &&
        createPortal(
          <div className="snackbars">
            <ActionSnackbar message={message}>
              <Button size="sm" variant="ghost" onClick={finish}>
                {t('Close', 'Закрыть')}
              </Button>
              <Button size="sm" onClick={reload}>
                {t('Reload', 'Обновить')}
              </Button>
            </ActionSnackbar>
          </div>,
          document.body,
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

  if (!query.data?.item) {
    return query.isPending ? (
      <div className="stack gap-3" aria-busy="true">
        <Shimmer className="h-3 w-2/3" />
        <Shimmer className="h-3 w-full" />
      </div>
    ) : (
      <button onClick={finish}>{t('Close', 'Закрыть')}</button>
    )
  }

  return (
    <div className="inline-edit">
      <InlineBody
        key={query.data.item.epoch}
        item={query.data.item}
        state={query.data.state}
        editable
        reload={() => void query.refetch()}
        finish={finish}
      />
    </div>
  )
}
