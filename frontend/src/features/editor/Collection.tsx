import { useEffect, useDeferredValue, useMemo, useRef, useState } from 'react'
import { Popover } from 'radix-ui'
import type { useCanvas } from '../board/useCanvas'
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query'
import {
  Check,
  Cloud as CloudIcon,
  Columns3,
  Plus,
  Search,
  Table2,
  ListFilter,
  Maximize,
  RefreshCw,
  Tag,
  Upload,
  X,
} from 'lucide-react'
import { FilterOptions } from '../board/collection/FilterOptions'
import { emptyFilters, filterItems } from '../board/collection/filters'
import { useSearchParams } from 'react-router'
import { ViewEditor } from '../board/collection/ViewEditor'
import { newView, placeableItems, planViews } from '../board/collection/views'
import { useApplyChanges } from '../board/useChanges'
import { mediaFiles, useMediaUpload } from '../board/collection/useMediaUpload'
import { QueryPlaceholder, Shimmer } from '@/components/Shimmer'
import { IconButton } from '@/components/kit'
import { Button } from '@/components/ui/button'
import type {
  Board,
  GetCollectionResponse,
  Item,
  Placement,
} from '@/gen/mind/v1/board_pb'
import { boardApi, cache } from '@/lib/api'
import { useText } from '@/lib/locale'
import { report } from '@/lib/notice'
import { FieldValue } from '../board/FieldValues'
import { displayOf, layoutKeys, visibleFields } from '../board/blocks'
import { kindName, kinds, type Kind } from '../board/model'

type Change = { add: Item[]; remove: string[]; uploaded?: boolean }

type Props = {
  boardId: string
  item: Item
  group?: Placement
  canvas?: ReturnType<typeof useCanvas>
  workspaceId: string
  editable: boolean
  open: (item: Item) => void
}

function columns(item: Item) {
  if (item.kind === 'drawing' || item.kind === 'shape') return []

  const content = item.content!

  if (content.fields.length)
    return visibleFields(content).map((field) => field.name)
  if (displayOf(item)) return []

  return Object.keys(content.properties).filter(
    (key) => key !== 'mediaType' && !layoutKeys.has(key),
  )
}

export function Collection({
  boardId,
  item,
  group,
  canvas,
  workspaceId,
  editable,
  open,
}: Props) {
  const t = useText()
  const apply = useApplyChanges(boardId)
  const [, navigate] = useSearchParams()
  const visual = !!group
  const filterGroup = canvas?.setFilters
  const [searching, searchMode] = useState(false)
  const [current, setCurrent] = useState(emptyFilters)
  const { media, tags, search, status } = current
  const picker = useRef<HTMLInputElement>(null)
  const [adding, setAdding] = useState(false)
  const [filter, setFilter] = useState('')
  const needle = useDeferredValue(search.trim().toLowerCase())
  const [picked, select] = useState<Item[]>([])
  const query = useDeferredValue(filter)
  const queryKey = ['collection', item.id]
  const collection = useQuery({
    queryKey,
    queryFn: () => boardApi.getCollection({ id: item.id }),
    staleTime: 0,
  })
  const previous = useRef(item)

  useEffect(() => {
    const before = previous.current
    previous.current = item

    // Tag matches change the board preview without editing the collection.
    if (before.version === item.version && before.collection === item.collection) {
      return
    }

    void cache.invalidateQueries(
      { queryKey: ['collection', item.id] },
      { cancelRefetch: false },
    )
  }, [item])

  const results = useQuery({
    queryKey: ['candidates', workspaceId, query],
    queryFn: () => boardApi.search({ workspaceId, query }),
    enabled: adding,
    staleTime: 0,
    placeholderData: keepPreviousData,
  })

  const edit = useMutation({
    mutationFn: ({ add, remove, uploaded }: Change) =>
      boardApi.editCollection({
        id: item.id,
        add: uploaded ? [] : add.map((entry) => entry.id),
        media: uploaded ? add.map(({ id, assetId }) => ({ id, assetId })) : [],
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
    async onSuccess() {
      select([])
      setFilter('')

      const board = cache.getQueryData<Board>(['board', boardId])
      const groups = board?.placements.filter(
        (p) => p.itemId === item.id && p.collectionLayout,
      )

      if (!board || !groups?.length) return

      try {
        const { items } = await boardApi.getCollection({ id: item.id })
        const change = await planViews(
          board,
          groups,
          items,
          t,
        )

        if (!change.place.length) return

        if (canvas) await canvas.history.save(change)
        else await apply.mutateAsync({ change })
      } catch (error) {
        report(error)
      }
    },
    onError(error, { add, uploaded }, before) {
      cache.setQueryData<GetCollectionResponse>(
        queryKey,
        (current) => current && before,
      )

      if (!uploaded) {
        select(add)
        setAdding(add.length > 0)
        report(error)
      }
    },
    onSettled: () => cache.invalidateQueries({ queryKey }),
  })
  const ownerWorkspace = item.workspaceId || workspaceId
  const { upload, pending } = useMediaUpload(ownerWorkspace, async (add) => {
    clear()
    await edit.mutateAsync({ add, remove: [], uploaded: true })
  })
  const busy = edit.isPending || pending

  function clear() {
    setCurrent(emptyFilters)
  }

  const { data } = collection
  const preset = group?.collectionView
  const cardMap = canvas?.items
  const entries = useMemo(
    () =>
      data?.items.map((entry) => {
        const current = cardMap?.get(entry.id)

        return current && current.version > entry.version ? current : entry
      }) ?? [],
    [data, cardMap],
  )
  const board = canvas?.board ?? cache.getQueryData<Board>(['board', boardId])
  const placeable = useMemo(
    () => board ? placeableItems(board, entries) : [],
    [entries, board],
  )
  const items = useMemo(
    () => filterItems(visual ? placeable : entries, preset),
    [visual, placeable, entries, preset],
  )
  const matching = useMemo(
    () => filterItems(items, { search: needle, tags, media, status }),
    [items, needle, tags, media, status],
  )
  const filtered = !!(media || tags.length || needle || status)
  const groupId = group?.id
  const drops = canvas?.collectionDrops

  useEffect(() => {
    if (!drops || !groupId || !editable) return

    const handlers = drops.current

    handlers.set(groupId, (files) => {
      if (!busy) void upload(files)
    })

    return () => {
      handlers.delete(groupId)
    }
  }, [drops, groupId, editable, busy, upload])

  useEffect(() => {
    if (!filterGroup || !groupId || !filtered || !data) return

    const ids = new Set(matching.map((entry) => entry.id))

    filterGroup((filters) => [
      ...filters.filter((f) => f.group !== groupId),
      { group: groupId, ids },
    ])

    return () =>
      filterGroup((filters) => filters.filter((f) => f.group !== groupId))
  }, [groupId, filterGroup, data, filtered, matching])

  const candidates =
    results.data?.items.filter(
      (entry) =>
        entry.id !== boardId &&
        entry.kind !== 'collection' &&
        !entries.some((existing) => entry.id === existing.id),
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
      <div
        className={visual ? 'collection-picker stack nodrag nopan' : 'stack'}
      >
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

  const searchBox = (
    <label>
      <Search size={16} />
      <input
        type="search"
        autoFocus={visual}
        onBlur={() => searchMode(false)}
        aria-label={t('Search collection', 'Поиск в коллекции')}
        placeholder={t('Search collection', 'Поиск в коллекции')}
        value={search}
        onChange={(event) =>
          setCurrent({ ...current, search: event.target.value })
        }
      />
    </label>
  )
  const options = (
    <FilterOptions
      items={items}
      matching={matching}
      value={current}
      change={setCurrent}
    />
  )

  const editor = editable && (
    <ViewEditor
      source={item}
      items={placeable}
      group={group}
      current={current}
      save={async (config, replace) => {
        const { data: latest } = await collection.refetch({ throwOnError: true })
        const board = cache.getQueryData<Board>(['board', boardId])

        if (!latest || !board?.canEdit) throw new Error('board unavailable')

        const base = replace && group ? group : newView(board, item.id, group)
        const view = { ...base, ...config }
        const change = await planViews(
          board,
          [view],
          latest.items,
          t,
          view.id,
        )

        if (canvas) {
          await canvas.history.save(change)
          canvas.fitGroup(change.place[0], true)
        } else {
          await apply.mutateAsync({ change, reference: item })
          navigate({ view: view.id })
        }

        clear()
      }}
      remove={
        group?.collectionView && canvas
          ? async () => {
              const remove = [...canvas.places.values()]
                .filter((p) => p.id === group.id || p.groupId === group.id)
                .map((p) => p.id)

              await canvas.history.save({ remove })
              canvas.fit()
            }
          : undefined
      }
    />
  )

  if (group && canvas) {
    const placed = new Set(
      [...canvas.places.values()]
        .filter((p) => p.groupId === group.id)
        .map((p) => p.itemId),
    )
    const outdated =
      placed.size !== items.length ||
      items.some((entry) => !placed.has(entry.id))

    return (
      <div
        className="group-tools nodrag nopan nowheel"
        onDoubleClick={(event) => event.stopPropagation()}
      >
        <button className="group-title" onClick={() => open(item)}>
          <strong>{preset?.name || name(item)}</strong>
          <small>
            {matching.length}
            {filtered && ' / ' + items.length}
          </small>
        </button>
        {searching || search ? (
          <div className="collection-filters">{searchBox}</div>
        ) : (
          <IconButton
            label={t('Search collection', 'Поиск в коллекции')}
            onClick={() => searchMode(true)}
          >
            <Search />
          </IconButton>
        )}
        <Popover.Root>
          <Popover.Trigger asChild>
            <Button
              variant="ghost"
              size="icon"
              aria-label={t('Filters', 'Фильтры')}
              aria-pressed={filtered}
            >
              <ListFilter />
            </Button>
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content
              side="bottom"
              sideOffset={10}
              className="collection-options stack"
            >
              {preset && (
                <div className="view-summary">
                  <strong>{preset.name}</strong>
                  <small>
                    {[
                      preset.search,
                      preset.media === 'video'
                        ? t('Videos', 'Видео')
                        : preset.media === 'image'
                          ? t('Images', 'Изображения')
                          : preset.media
                            ? t('Other cards', 'Другие карточки')
                            : '',
                      ...preset.tags.map((tag) =>
                        tag.substring(tag.indexOf(':') + 1),
                      ),
                      preset.status,
                    ]
                      .filter(Boolean)
                      .join(' · ') || t('All cards', 'Все карточки')}
                  </small>
                </div>
              )}
              {options}
              {filtered && (
                <Button variant="ghost" size="sm" onClick={clear}>
                  {t('Clear filters', 'Сбросить фильтры')}
                </Button>
              )}
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
        {filtered && (
          <IconButton
            label={t('Clear filters', 'Сбросить фильтры')}
            onClick={clear}
          >
            <X />
          </IconButton>
        )}
        <span className="group-divider" />
        {editable && (
          <>
            <IconButton
              label={t('Cloud', 'Облако')}
              aria-pressed={group.collectionLayout === 'cloud'}
              onClick={() => void canvas.arrangeCollection(group, 'cloud')}
            >
              <CloudIcon />
            </IconButton>
            <IconButton
              label={t('Masonry', 'Плитка')}
              aria-pressed={group.collectionLayout === 'masonry'}
              onClick={() => void canvas.arrangeCollection(group, 'masonry')}
            >
              <Columns3 />
            </IconButton>
            <input
              type="file"
              hidden
              multiple
              ref={picker}
              accept={mediaFiles}
              aria-label={t('Media files', 'Медиафайлы')}
              onChange={(event) => {
                if (event.target.files) void upload(event.target.files)

                event.target.value = ''
              }}
            />

            <IconButton
              label={t('Add media', 'Добавить медиа')}
              disabled={busy}
              onClick={() => picker.current?.click()}
            >
              <Upload />
            </IconButton>
            <IconButton
              label={t('Add cards', 'Добавить карточки')}
              disabled={busy}
              onClick={() => setAdding(true)}
            >
              <Plus />
            </IconButton>
          </>
        )}
        {editable && outdated && !busy && (
          <IconButton
            label={t('Refresh view', 'Обновить вид')}
            onClick={() =>
              void canvas.arrangeCollection(
                group,
                group.collectionLayout as 'cloud' | 'masonry',
              )
            }
          >
            <RefreshCw />
          </IconButton>
        )}
        {editor}
        <IconButton label={t('Table', 'Таблица')} onClick={() => open(item)}>
          <Table2 />
        </IconButton>
        <IconButton
          label={t('Fit collection', 'Вписать коллекцию')}
          onClick={() => canvas.fitGroup(group)}
        >
          <Maximize />
        </IconButton>
        {pending && <Shimmer className="h-1 w-12" />}
      </div>
    )
  }

  return (
    <section
      className="stack"
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes('Files')) event.preventDefault()
      }}
      onDrop={(event) => {
        if (!event.dataTransfer.files.length) return

        event.preventDefault()
        event.stopPropagation()

        if (editable && !busy) void upload(event.dataTransfer.files)
      }}
    >
      {editable && (
        <input
          type="file"
          hidden
          multiple
          ref={picker}
          accept={mediaFiles}
          aria-label={t('Media files', 'Медиафайлы')}
          onChange={(event) => {
            if (event.target.files) void upload(event.target.files)

            event.target.value = ''
          }}
        />
      )}
      <div className="row flex-wrap">
        {editor}
        <small>
          {t('Items', 'Объекты')} · {matching.length}
          {matching.length !== items.length && ' / ' + items.length}
        </small>
        {editable && (
          <>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => picker.current?.click()}
            >
              <Upload />
              {t('Add media', 'Добавить медиа')}
            </Button>
            <Button disabled={busy} onClick={() => setAdding(true)}>
              <Plus />
              {t('Add cards', 'Добавить карточки')}
            </Button>
          </>
        )}
      </div>
      {pending && <Shimmer className="h-20 w-full rounded-xl" />}
      {items.length > 0 && (
        <div className="collection-filters">
          {searchBox}
          {options}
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
          <Button size="sm" variant="ghost" onClick={clear}>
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
                const content = entry.content!
                const visible = visibleFields(content)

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
                      const value = visible.find(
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
                            disabled={busy}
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
