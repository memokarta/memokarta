import type { Item } from '@/gen/mind/v1/board_pb'
import type { Translate } from '@/lib/locale'

export function facets(t: Translate) {
  return [
    ['style', t('Style', 'Стиль')],
    ['subject', t('Subject', 'Тема')],
    ['discipline', t('Discipline', 'Направление')],
    ['technique', t('Technique', 'Техника')],
    ['tool', t('Tool', 'Инструмент')],
    ['contentType', t('Content type', 'Тип контента')],
  ] as const
}

const keys = new Map(
  facets((en) => en).map(([id, label]) => [label.toLowerCase(), id]),
)

export function filterTags(item: Item) {
  const { tags, properties, fields } = item.content!
  const values = new Set(tags)

  for (const [name, value] of [
    ...Object.entries(properties),
    ...fields.map((field) => [field.name, field.value]),
  ]) {
    const key = name === 'contentType' ? name : keys.get(name.toLowerCase())

    if (!key) continue

    for (const entry of value.split(',')) {
      if (entry.trim()) values.add(key + ':' + entry.trim())
    }
  }

  return values
}
