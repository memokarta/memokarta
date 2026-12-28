import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { Item } from '@/gen/mind/v1/board_pb'
import { useText } from '@/lib/locale'
import { mediaKind } from './group'
import { statusOf, type Filters } from './filters'
import { facets, filterTags } from './facets'

type Props = {
  items: Item[]
  matching: Item[]
  value: Filters
  change: (value: Filters) => void
}

export function FilterOptions({ items, matching, value, change }: Props) {
  const t = useText()
  const { media, tags, status } = value
  const statuses = [
    ...new Set([status, ...items.map(statusOf)].filter(Boolean)),
  ].sort()
  const groups = facets(t)

  function tagLabel(tag: string) {
    const group = groups.find(([id]) => tag.startsWith(id + ':'))

    return group ? group[1] + ' · ' + tag.slice(group[0].length + 1) : tag
  }

  const counts = new Map<string, number>()

  for (const entry of matching) {
    for (const tag of filterTags(entry)) {
      if (!tags.includes(tag)) counts.set(tag, (counts.get(tag) ?? 0) + 1)
    }
  }

  return (
    <>
      {(media || items.some((entry) => mediaKind(entry) !== 'card')) && (
        <select
          aria-label={t('Media kind', 'Тип медиа')}
          value={media}
          onChange={(event) => change({ ...value, media: event.target.value })}
        >
          <option value="">{t('All types', 'Все типы')}</option>
          <option value="image">{t('Images', 'Изображения')}</option>
          <option value="video">{t('Videos', 'Видео')}</option>
          <option value="card">{t('Other cards', 'Другие карточки')}</option>
        </select>
      )}
      {[...groups, ['', t('Tags', 'Метки')] as const].map(([key, label]) => {
        const options = [...counts]
          .filter(([tag]) =>
            key
              ? tag.startsWith(key + ':')
              : !groups.some(([id]) => tag.startsWith(id + ':')),
          )
          .sort((a, b) => b[1] - a[1])

        if (!options.length) return null

        return (
          <select
            key={key}
            aria-label={key ? label : t('Filter by tag', 'Фильтр по метке')}
            value=""
            onChange={(event) =>
              change({ ...value, tags: [...tags, event.target.value] })
            }
          >
            <option disabled value="">
              {label}
            </option>
            {options.map(([tag, count]) => (
              <option key={tag} value={tag}>
                {key ? tag.slice(key.length + 1) : tag} ({count})
              </option>
            ))}
          </select>
        )
      })}
      {tags.map((tag) => (
        <Button
          key={tag}
          type="button"
          size="sm"
          variant="secondary"
          onClick={() =>
            change({ ...value, tags: tags.filter((entry) => entry !== tag) })
          }
        >
          {tagLabel(tag)}
          <X />
        </Button>
      ))}
      {(statuses.length > 0 || status) && (
        <select
          aria-label={t('Status', 'Статус')}
          value={status}
          onChange={(event) => change({ ...value, status: event.target.value })}
        >
          <option value="">{t('All statuses', 'Все статусы')}</option>
          {statuses.map((value) => (
            <option key={value}>{value}</option>
          ))}
        </select>
      )}
    </>
  )
}
