import { useDeferredValue, useState } from 'react'
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query'
import { Check, Plus, Tag, X } from 'lucide-react'
import { QueryPlaceholder } from '@/components/Shimmer'
import { IconButton } from '@/components/kit'
import { Button } from '@/components/ui/button'
import type { GetCollectionResponse, Item } from '@/gen/mind/v1/board_pb'
import { boardApi, cache } from '@/lib/api'
import { useText } from '@/lib/locale'
import { report } from '@/lib/notice'
import { kindName, kinds, type Kind } from '../board/model'

type Props = {
  item: Item
  workspaceId: string
  editable: boolean
  open: (item: Item) => void
}

export function Collection({ item, workspaceId, editable, open }: Props) {
  const t = useText()
  const [adding, setAdding] = useState(false)
  const [filter, setFilter] = useState('')
  const [picked, select] = useState<Item[]>([])
  const query = useDeferredValue(filter)
  const queryKey = ['collection', item.id]
  const collection = useQuery({
    queryKey,
    queryFn: () => boardApi.getCollection({ id: item.id }),
    staleTime: 0,
  })
  const results = useQuery({
    queryKey: ['candidates', workspaceId, query],
    queryFn: () => boardApi.search({ workspaceId, query }),
    enabled: adding,
    staleTime: 0,
    placeholderData: keepPreviousData,
  })
  const edit = useMutation({
    mutationFn: ({ add, remove }: { add: Item[]; remove: string[] }) =>
      boardApi.editCollection({
        id: item.id,
        add: add.map((entry) => entry.id),
        remove,
      }),
    async onMutate({ add, remove }) {
      await cache.cancelQueries({ queryKey })

      const before = cache.getQueryData<GetCollectionResponse>(queryKey)

      cache.setQueryData<GetCollectionResponse>(
        queryKey,
        (current) =>
          current && {
            ...current,
            items: [
              ...current.items.filter((entry) => !remove.includes(entry.id)),
              ...add.filter(
                (entry) => !current.items.some((i) => i.id === entry.id),
              ),
            ],
            picked: [
              ...current.picked.filter((id) => !remove.includes(id)),
              ...add.map((entry) => entry.id),
            ],
          },
      )
      setAdding(false)

      return before
    },
    onSuccess() {
      select([])
      setFilter('')
    },
    onError(error, { add }, before) {
      cache.setQueryData<GetCollectionResponse>(
        queryKey,
        (current) => current && before,
      )
      setAdding(add.length > 0)
      report(error)
    },
    onSettled: () => cache.invalidateQueries({ queryKey }),
  })
  const { data } = collection
  const items = data?.items ?? []
  const candidates =
    results.data?.items.filter(
      (entry) =>
        entry.kind !== 'collection' &&
        !items.some((existing) => entry.id === existing.id),
    ) ?? []
  const fields = Array.from(
    new Set(
      items.flatMap((entry) =>
        ['drawing', 'shape'].includes(entry.kind)
          ? []
          : Object.keys(entry.content!.properties),
      ),
    ),
  ).slice(0, 8)

  function name(entry: Item) {
    return (
      entry.content!.title || entry.content!.text || kindName(entry.kind, t)
    )
  }

  if (!data) return <QueryPlaceholder query={collection} />

  if (adding)
    return (
      <div className="stack">
        <input
          type="search"
          autoFocus
          placeholder={t('Find a card…', 'Найти карточку…')}
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
        />
        <div className="max-h-72 overflow-auto" aria-busy={results.isFetching}>
          <QueryPlaceholder query={results} />
          {candidates.map((entry) => (
            <label
              key={entry.id}
              className="row p-3 rounded-xl hover:bg-muted cursor-pointer"
            >
              <input
                type="checkbox"
                checked={picked.some((pick) => pick.id === entry.id)}
                onChange={(event) => {
                  select(
                    event.target.checked
                      ? [...picked, entry]
                      : picked.filter((pick) => pick.id !== entry.id),
                  )
                }}
              />
              <span className="flex-1 truncate">{name(entry)}</span>
              <small>{kindName(entry.kind, t)}</small>
            </label>
          ))}
          {!candidates.length && results.data && !results.isPlaceholderData && (
            <p className="hint p-4">
              {t('No other cards found.', 'Других карточек нет.')}
            </p>
          )}
        </div>
        <div className="row">
          <Button
            variant="outline"
            onClick={() => {
              setAdding(false)
              select([])
            }}
          >
            {t('Cancel', 'Отмена')}
          </Button>
          <Button
            className="flex-1"
            disabled={edit.isPending || !picked.length}
            onClick={() => edit.mutate({ add: picked, remove: [] })}
          >
            <Check />
            {t('Add', 'Добавить')} ({picked.length})
          </Button>
        </div>
      </div>
    )

  return (
    <section className="stack">
      <div className="between">
        <small>
          {t('Items', 'Объекты')} · {items.length}
        </small>
        {editable && (
          <Button disabled={edit.isPending} onClick={() => setAdding(true)}>
            <Plus />
            {t('Add cards', 'Добавить карточки')}
          </Button>
        )}
      </div>
      {!items.length ? (
        <p className="hint">
          {t(
            'Choose existing cards. Their content stays in sync wherever you use them.',
            'Выберите карточки. Изменения будут видны везде, где вы их используете.',
          )}
        </p>
      ) : (
        <div className="collection-table">
          <table>
            <thead>
              <tr>
                <th>{t('Card', 'Карточка')}</th>
                {fields.map((field) => (
                  <th key={field}>{field}</th>
                ))}
                <th />
              </tr>
            </thead>
            <tbody>
              {items.map((entry) => {
                const Icon = kinds[entry.kind as Kind].icon

                return (
                  <tr key={entry.id}>
                    <td>
                      <button
                        className="row w-full"
                        onClick={() => open(entry)}
                      >
                        <Icon size={16} />
                        <span className="truncate">{name(entry)}</span>
                      </button>
                    </td>
                    {fields.map((field) => (
                      <td key={field}>{entry.content!.properties[field]}</td>
                    ))}
                    <td>
                      {data.picked.includes(entry.id) ? (
                        editable && (
                          <IconButton
                            label={t(
                              'Remove from collection',
                              'Исключить из коллекции',
                            )}
                            disabled={edit.isPending}
                            onClick={() =>
                              edit.mutate({ add: [], remove: [entry.id] })
                            }
                          >
                            <X />
                          </IconButton>
                        )
                      ) : (
                        <Tag
                          size={15}
                          aria-label={t(
                            'Included by tag',
                            'Добавлено по метке',
                          )}
                        />
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
