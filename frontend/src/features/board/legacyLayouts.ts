import { create } from '@bufbuild/protobuf'
import {
  CardFieldSchema,
  type CardField,
  type Content,
} from '@/gen/mind/v1/board_pb'

// Previous cards stored display values as properties. Convert them for
// presentation only. Reads and unrelated edits leave the stored content intact.
export function layoutName(display?: string) {
  switch (display) {
    case 'endpoint':
      return 'compact'
    case 'screen':
      return 'cover'
    case 'report':
      return 'summary'
    default:
      return display
  }
}

export function fieldColor(tone: string) {
  switch (tone) {
    case 'ok':
      return 'green'
    case 'review':
      return 'blue'
    case 'gap':
      return 'red'
    default:
      return tone
  }
}

export function layoutContent(content: Content) {
  const values = content.properties
  const display = layoutName(values.display)
  const preview =
    display === 'preview' &&
    (values.method ||
      values.path ||
      values.api_id ||
      values.api_url ||
      values.status)

  if (!display || (!preview && display === values.display)) return content

  const properties: Record<string, string> = { ...values, display }
  const fields: CardField[] = []

  function take(key: string, kind: string, tone?: string) {
    const value = values[key]

    if (!value) return

    const label = key[0].toUpperCase() + key.slice(1)
    const name = content.fields.some((field) => field.name === label)
      ? key
      : label

    fields.push(create(CardFieldSchema, { name, kind, value, tone }))
    delete properties[key]
  }

  if (preview || display === 'compact') {
    take('method', 'badge')
    take('path', 'code')
  }

  if (preview || display === 'compact' || display === 'summary') {
    take('status', 'status', values.status_tone)
    delete properties.status_tone
  }

  if (preview) {
    if (values.api_id) properties.item_id = values.api_id
    if (values.api_url) properties.link_url = values.api_url

    delete properties.api_id
    delete properties.api_url
  }

  return {
    ...content,
    properties,
    fields: [...fields, ...content.fields],
    composition: fields.length
      ? fields.map((field) => field.name)
      : content.composition,
  }
}
