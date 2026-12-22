import type { CardField, Content } from '@/gen/mind/v1/board_pb'
import { sourceUrl } from './blocks'
import { Source } from './Sources'

export function visibleFields(content: Content) {
  if (!content.composition.length) return content.fields

  const values = new Map(content.fields.map((field) => [field.name, field]))

  return content.composition.flatMap((name) => values.get(name) ?? [])
}

export function FieldValue({ field }: { field: CardField }) {
  const { name, value, kind, tone } = field

  if (kind === 'link') {
    const href = sourceUrl(value)

    if (href) return <Source href={href} label={name} />
  }

  return (
    <span
      className="field-value"
      data-type={kind}
      data-tone={tone}
      title={value}
    >
      <span>{value}</span>
    </span>
  )
}

export function FieldValues({
  content,
  full,
}: {
  content: Content
  full?: boolean
}) {
  const fields = full ? content.fields : visibleFields(content)

  if (!fields.length) return null

  return (
    <dl className="field-values" data-expanded={full}>
      {fields.map((field) => {
        const href = sourceUrl(field.sourceUrl)
        const compact = ['solid', 'dashed', 'link'].includes(field.kind)
        const hiddenLabel = compact || (!full && field.kind === 'status')

        return (
          <div className="field-pair" key={field.name}>
            <dt className={hiddenLabel ? 'sr-only' : undefined}>
              {field.name}
            </dt>
            <dd>
              <FieldValue field={field} />
            </dd>
            {href && (
              <dd className="field-citation">
                <Source
                  href={href}
                  label={field.sourceLabel || new URL(href).hostname}
                />
              </dd>
            )}
          </div>
        )
      })}
    </dl>
  )
}
