import { mediaSize } from '@/lib/media'
import { useDeferredValue, useState } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Plus, Search as Lens } from 'lucide-react'
import type { Board, Item } from '@/gen/mind/v1/board_pb'
import { QueryPlaceholder } from '@/components/Shimmer'
import { Modal, IconButton } from '@/components/kit'
import { boardApi, fileUrl } from '@/lib/api'
import { useText } from '@/lib/locale'
import { report } from '@/lib/notice'
import { initialTabs } from '../board/tabView'
import { measureImage } from '../board/imageSize'
import { useApplyChanges } from '../board/useChanges'
import { kinds, kindName, title, type Kind } from '../board/model'

type Props = {
  board?: Board
  workspaceId: string
  exclude?: string
  allowedKinds?: Kind[]
  close: () => void
  open: (item: Item) => void
}

export function Search({
  board,
  workspaceId,
  exclude,
  allowedKinds,
  close,
  open,
}: Props) {
  const t = useText()
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState(allowedKinds?.length === 1 ? allowedKinds[0] : '')
  const [tag, setTag] = useState('')
  const placement = useApplyChanges(board?.board?.id ?? '')
  const input = {
    workspaceId,
    kind,
    tag: useDeferredValue(tag),
    query: useDeferredValue(query),
  }
  const response = useQuery({
    queryKey: ['search', input],
    queryFn: () => boardApi.search(input),
    staleTime: 0,
    placeholderData: keepPreviousData,
  })

  const results = response.data?.items.filter(
    (entry) => entry.id !== exclude &&
      (!allowedKinds || allowedKinds.includes(entry.kind as Kind)),
  )

  async function place(item: Item) {
    if (!board) return

    const size =
      item.kind === 'image'
        ? await measureImage(fileUrl(item.assetId))
        : mediaSize(item.assetType) ?? kinds[item.kind as Kind]
    const write = placement.mutateAsync({
      reference: item,
      change: {
        place: [
          {
            itemId: item.id,
            tabs: item.kind === 'tab_view' ? initialTabs(t) : [],
            layer: ['tab_view', 'frame', 'column'].includes(item.kind) ? -1 : 0,
            id: crypto.randomUUID(),
            width: size.width,
            height: size.height,
            x: Math.max(0, ...board.placements.map((p) => p.x + p.width)) + 50,
            y: Math.min(0, ...board.placements.map((p) => p.y)),
          },
        ],
      },
    })

    close()
    await write
  }

  return (
    <Modal
      title={
        board
          ? t('Search workspace', 'Поиск в пространстве')
          : t('Link a card', 'Ссылка на карточку')
      }
      close={close}
      className="sm:max-w-xl"
    >
      <div className="row">
        <Lens size={19} />
        <input
          type="search"
          autoFocus
          aria-label={t('Search', 'Поиск')}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t(
            'Find a board, card or source…',
            'Найти доску, карточку или источник…',
          )}
        />
      </div>
      <div className="row">
        <select
          value={kind}
          aria-label={t('Type', 'Тип')}
          onChange={(event) => setKind(event.target.value)}
        >
          {allowedKinds?.length !== 1 && (
            <option value="">{t('All types', 'Все типы')}</option>
          )}
          {(allowedKinds ?? Object.keys(kinds)).map((key) => (
            <option value={key} key={key}>
              {kindName(key, t)}
            </option>
          ))}
        </select>
        <input
          value={tag}
          placeholder={t('Filter by tag', 'Метка')}
          onChange={(event) => setTag(event.target.value)}
        />
      </div>
      <div
        className="max-h-[52dvh] overflow-auto"
        aria-busy={response.isFetching}
      >
        <QueryPlaceholder query={response} />
        {results?.map((item) => {
          const Icon = kinds[item.kind as Kind].icon

          return (
            <div key={item.id} className="row rounded-xl px-2 hover:bg-muted">
              <button
                type="button"
                className="row flex-1 text-left py-3"
                onClick={() => open(item)}
              >
                <Icon size={18} />
                <div className="min-w-0">
                  <p className="truncate font-medium">{title(item, t)}</p>
                  <small className="block truncate">
                    {item.content!.text ||
                      item.content!.url ||
                      kindName(item.kind, t)}
                  </small>
                </div>
              </button>
              {board?.canEdit && item.id !== board.board!.id && (
                <IconButton
                  label={t('Place on this board', 'Добавить на эту доску')}
                  onClick={() => void place(item).catch(report)}
                >
                  <Plus />
                </IconButton>
              )}
            </div>
          )
        })}
        {!response.isPlaceholderData && results?.length === 0 && (
          <p className="hint text-center p-5">
            {t('No matching items.', 'Ничего не найдено.')}
          </p>
        )}
      </div>
    </Modal>
  )
}
