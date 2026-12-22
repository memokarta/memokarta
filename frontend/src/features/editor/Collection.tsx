import { useDeferredValue, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Check, Plus, Tag, X } from 'lucide-react'
import { IconButton } from '@/components/kit'
import { Button } from '@/components/ui/button'
import type { Item } from '@/gen/mind/v1/board_pb'
import { boardApi } from '@/lib/api'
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
  const [picked, select] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const query = useDeferredValue(filter)
  const { data, refetch, error } = useQuery({
    queryKey: ['collection', item.id, item.version],
    queryFn: () => boardApi.getCollection({ id: item.id }),
    staleTime: 0,
  })
  const results = useQuery({
    queryKey: ['candidates', workspaceId, query],
    queryFn: () => boardApi.search({ workspaceId, query }),
    enabled: adding,
    staleTime: 0,
  })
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

  async function edit(add: string[], remove: string[]) {
    setBusy(true)

    try {
      await boardApi.editCollection({ id: item.id, add, remove })
      await refetch()
      select([])
      setAdding(false)
      setFilter('')
    } catch (error) {
      report(error)
    } finally {
      setBusy(false)
    }
  }

  function name(entry: Item) {
    return (
      entry.content!.title || entry.content!.text || kindName(entry.kind, t)
    )
  }

  if (error)
    return (
      <Button onClick={() => void refetch()}>{t('Retry', 'Повторить')}</Button>
    )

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
        <div className="max-h-72 overflow-auto">
          {candidates.map((entry) => (
            <label
              key={entry.id}
              className="row p-3 rounded-xl hover:bg-muted cursor-pointer"
            >
              <input
                type="checkbox"
                checked={picked.includes(entry.id)}
                onChange={(event) => {
                  select(
                    event.target.checked
                      ? [...picked, entry.id]
                      : picked.filter((id) => id !== entry.id),
                  )
                }}
              />
              <span className="flex-1 truncate">{name(entry)}</span>
              <small>{kindName(entry.kind, t)}</small>
            </label>
          ))}
          {!candidates.length && !results.isPending && (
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
            disabled={busy || !picked.length}
            onClick={() => void edit(picked, [])}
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
          <Button onClick={() => setAdding(true)}>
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
                      {data?.picked.includes(entry.id) ? (
                        editable && (
                          <IconButton
                            label={t(
                              'Remove from collection',
                              'Исключить из коллекции',
                            )}
                            disabled={busy}
                            onClick={() => void edit([], [entry.id])}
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
