import { useDeferredValue, useMemo, useState } from 'react'
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query'
import { Check, Plus, Search, Tag, X } from 'lucide-react'
import { QueryPlaceholder } from '@/components/Shimmer'
import { IconButton } from '@/components/kit'
import { Button } from '@/components/ui/button'
import type { GetCollectionResponse, Item } from '@/gen/mind/v1/board_pb'
import { boardApi, cache } from '@/lib/api'
import { useText } from '@/lib/locale'
import { report } from '@/lib/notice'
import { FieldValue } from '../board/FieldValues'
import { displayOf, layoutKeys, visibleFields } from '../board/blocks'
import { layoutContent } from '../board/legacyLayouts'
import { kindName, kinds, type Kind } from '../board/model'

type Props = {
  item: Item
  workspaceId: string
  editable: boolean
  open: (item: Item) => void
}

function columns(item: Item) {
  if (item.kind === 'drawing' || item.kind === 'shape') return []

  const content = layoutContent(item.content!)

  if (content.fields.length)
    return visibleFields(content).map((field) => field.name)
  if (displayOf(item)) return []

  return Object.keys(content.properties).filter((key) => !layoutKeys.has(key))
}

function statusOf(item: Item) {
  const { fields, properties } = layoutContent(item.content!)
  const status = fields.find((field) => field.kind === 'status')

  if (status) return status.value.trim()

  const match = Object.entries(properties).find(([key]) =>
    /^(status|статус)$/i.test(key.trim()),
  )

  return match?.[1].trim() ?? ''
}

export function Collection({ item, workspaceId, editable, open }: Props) {
  const t = useText()
  const [adding, setAdding] = useState(false)
  const [filter, setFilter] = useState('')
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('')
  const needle = useDeferredValue(search.trim().toLowerCase())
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
  const statuses = useMemo(() => {
    const values = data?.items.map(statusOf).filter(Boolean)

    return [...new Set(values)].sort()
  }, [data])
  const matching = useMemo(
    () =>
      data?.items.filter((entry) => {
        if (status && statusOf(entry) !== status) return false
        if (!needle) return true

        const { title, text, url, tags, properties, fields } = entry.content!
        const values = fields.flatMap((field) => [
          field.name,
          field.value,
          field.sourceLabel,
          field.sourceUrl,
        ])

        return [
          title,
          text,
          url,
          ...tags,
          ...values,
          ...Object.values(properties),
        ].some((value) => value.toLowerCase().includes(needle))
      }) ?? [],
    [data, status, needle],
  )
  const candidates =
    results.data?.items.filter(
      (entry) =>
        entry.kind !== 'collection' &&
        !items.some((existing) => entry.id === existing.id),
    ) ?? []
  const fields = [...new Set(items.flatMap(columns))].slice(0, 8)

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
          {t('Items', 'Объекты')} · {matching.length}
          {matching.length !== items.length && ' / ' + items.length}
        </small>
        {editable && (
          <Button disabled={edit.isPending} onClick={() => setAdding(true)}>
            <Plus />
            {t('Add cards', 'Добавить карточки')}
          </Button>
        )}
      </div>
      {items.length > 0 && (
        <div className="collection-filters">
          <label>
            <Search size={16} />
            <input
              type="search"
              aria-label={t('Search collection', 'Поиск в коллекции')}
              placeholder={t('Search collection', 'Поиск в коллекции')}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
          {(statuses.length > 0 || status) && (
            <select
              aria-label={t('Status', 'Статус')}
              value={status}
              onChange={(event) => setStatus(event.target.value)}
            >
              <option value="">{t('All statuses', 'Все статусы')}</option>
              {statuses.map((value) => (
                <option key={value}>{value}</option>
              ))}
            </select>
          )}
        </div>
      )}
      {!items.length ? (
        <p className="hint">
          {t(
            'Choose existing cards. Their content stays in sync wherever you use them.',
            'Выберите карточки. Изменения будут видны везде, где вы их используете.',
          )}
        </p>
      ) : !matching.length ? (
        <div className="between">
          <span className="hint">
            {t('No matching cards.', 'Карточек не найдено.')}
          </span>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setStatus('')
              setSearch('')
            }}
          >
            {t('Clear filters', 'Сбросить фильтры')}
          </Button>
        </div>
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
              {matching.map((entry) => {
                const Icon = kinds[entry.kind as Kind].icon
                const content = layoutContent(entry.content!)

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
                    {fields.map((field) => {
                      const value = content.fields.find(
                        (value) => value.name === field,
                      )

                      return (
                        <td key={field}>
                          {value ? (
                            <FieldValue field={value} />
                          ) : (
                            !layoutKeys.has(field) && content.properties[field]
                          )}
                        </td>
                      )
                    })}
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
