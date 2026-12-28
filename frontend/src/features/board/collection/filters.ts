import type { CollectionView, Item } from '@/gen/mind/v1/board_pb'
import { visibleFields } from '../blocks'
import { filterTags } from './facets'
import { mediaKind } from './group'

export type Filters = Pick<
  CollectionView,
  'media' | 'tags' | 'status' | 'search'
>
export const emptyFilters: Filters = {
  search: '',
  media: '',
  tags: [],
  status: '',
}

export function statusOf(item: Item) {
  const status = visibleFields(item.content!).find(
    (field) => field.kind === 'status',
  )

  return status?.value.trim() ?? ''
}

function normalize(value: string) {
  return value.toLowerCase().replaceAll('-', ' ')
}

export function filterItems(items: Item[], filters?: Filters) {
  if (!filters) return items

  const { search, status, tags, media } = filters
  const words = normalize(search.trim()).split(/\s+/).filter(Boolean)

  return items.filter((entry) => {
    if (status && statusOf(entry) !== status) return false
    if (media && mediaKind(entry) !== media) return false

    if (tags.length) {
      const labels = filterTags(entry)

      if (!tags.every((tag) => labels.has(tag))) return false
    }

    if (!words.length) return true

    const content = entry.content!
    const fields = content.fields.flatMap((field) => [
      field.name,
      field.value,
      field.sourceLabel,
      field.sourceUrl,
    ])
    const terms = [
      content.title,
      content.text,
      content.url,
      ...content.tags,
      ...fields,
      ...Object.values(content.properties),
    ].map(normalize)

    return words.every((word) => terms.some((term) => term.includes(word)))
  })
}
