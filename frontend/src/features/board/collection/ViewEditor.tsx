import { create } from '@bufbuild/protobuf'
import { Cloud, Columns3, CopyPlus, Pencil, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { IconButton, Modal } from '@/components/kit'
import { Button } from '@/components/ui/button'
import {
  CollectionViewSchema,
  type Item,
  type Placement,
} from '@/gen/mind/v1/board_pb'
import { useText } from '@/lib/locale'
import { report } from '@/lib/notice'
import { FilterOptions } from './FilterOptions'
import { emptyFilters, filterItems, type Filters } from './filters'
import type { Layout } from './group'

type Props = {
  source: Item
  items: Item[]
  group?: Placement
  current: Filters
  save: (
    view: Pick<Placement, 'collectionLayout' | 'collectionView'>,
    replace: boolean,
  ) => Promise<void>
  remove?: () => Promise<void>
}

export function ViewEditor({
  source,
  items,
  group,
  current,
  save,
  remove,
}: Props) {
  const t = useText()
  const [dialog, show] = useState<'new' | 'edit'>()
  const [filters, change] = useState<Filters>(emptyFilters)
  const [name, rename] = useState('')
  const [mode, layout] = useState<Layout>('cloud')
  const [busy, pending] = useState(false)
  const preset = group?.collectionView
  const editing = dialog === 'edit'
  const filtered = Boolean(
    current.search.trim() || current.media || current.tags.length || current.status,
  )
  const action = filtered
    ? t('Save as view', 'Сохранить как вид')
    : t('New view', 'Новый вид')
  const title = editing
    ? t('Edit view', 'Изменить вид')
    : action

  function open(edit: boolean) {
    const selection = {
      search: [preset?.search, current.search].filter(Boolean).join(' '),
      media: current.media || preset?.media || '',
      status: current.status || preset?.status || '',
      tags: [...new Set([...(preset?.tags ?? []), ...current.tags])],
    }

    change(edit && preset ? preset : selection)
    rename(edit ? (preset?.name ?? '') : '')
    layout(group?.collectionLayout === 'masonry' ? 'masonry' : 'cloud')
    show(edit ? 'edit' : 'new')
  }

  async function submit(deleting = false) {
    if (busy) return

    pending(true)

    try {
      if (deleting && remove) await remove()
      else {
        const collectionView = create(CollectionViewSchema, {
          ...filters,
          name: name.trim(),
          search: filters.search.trim(),
        })
        await save({ collectionLayout: mode, collectionView }, editing)
      }

      show(undefined)
    } catch (error) {
      report(error)
    } finally {
      pending(false)
    }
  }

  const matches = dialog ? filterItems(items, filters) : []

  return (
    <>
      {group ? (
        <IconButton label={action} onClick={() => open(false)}>
          <CopyPlus />
        </IconButton>
      ) : (
        <Button variant="outline" onClick={() => open(false)}>
          <CopyPlus />
          {action}
        </Button>
      )}
      {preset && (
        <IconButton
          label={t('Edit view', 'Изменить вид')}
          onClick={() => open(true)}
        >
          <Pencil />
        </IconButton>
      )}
      {dialog && (
        <Modal
          title={title}
          close={() => {
            if (!busy) show(undefined)
          }}
          className="view-editor"
        >
          <form
            className="stack"
            onSubmit={(event) => {
              event.preventDefault()
              void submit()
            }}
          >
            <label className="field">
              {t('View name', 'Название вида')}
              <input
                required
                autoFocus
                maxLength={120}
                value={name}
                placeholder={source.content!.title}
                onChange={(event) => rename(event.target.value)}
              />
            </label>
            <div className="row">
              {(['cloud', 'masonry'] as const).map((value) => (
                <Button
                  className="flex-1"
                  key={value}
                  type="button"
                  aria-pressed={mode === value}
                  variant={mode === value ? 'secondary' : 'outline'}
                  onClick={() => layout(value)}
                >
                  {value === 'cloud' ? (
                    <>
                      <Cloud />
                      {t('Cloud', 'Облако')}
                    </>
                  ) : (
                    <>
                      <Columns3 />
                      {t('Masonry', 'Плитка')}
                    </>
                  )}
                </Button>
              ))}
            </div>
            <div className="between">
              <strong>{t('Filters', 'Фильтры')}</strong>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => change(emptyFilters)}
              >
                {t('Clear filters', 'Сбросить фильтры')}
              </Button>
            </div>
            <input
              type="search"
              aria-label={t('Search collection', 'Поиск в коллекции')}
              placeholder={t('Search collection', 'Поиск в коллекции')}
              value={filters.search}
              onChange={(event) =>
                change({ ...filters, search: event.target.value })
              }
            />
            <div className="view-facets">
              <FilterOptions
                items={items}
                matching={matches}
                value={filters}
                change={change}
              />
            </div>
            <div className="row">
              {editing && remove && (
                <IconButton
                  type="button"
                  label={t('Remove view', 'Убрать вид')}
                  disabled={busy}
                  onClick={() => void submit(true)}
                >
                  <Trash2 />
                </IconButton>
              )}
              <span className="hint flex-1 truncate">
                {source.content!.title} · {matches.length} / {items.length}
              </span>
              <Button type="submit" disabled={!name.trim() || busy}>
                {editing
                  ? t('Save view', 'Сохранить вид')
                  : t('Add to board', 'Добавить на доску')}
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </>
  )
}
