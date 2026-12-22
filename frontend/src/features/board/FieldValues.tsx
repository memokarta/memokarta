import type { CardField, Content } from '@/gen/mind/v1/board_pb'
import { sourceUrl, visibleFields } from './blocks'
import { fieldColor } from './legacyLayouts'
import { Source } from './Sources'

export function FieldValue({
  field,
  compact = false,
}: {
  field: CardField
  compact?: boolean
}) {
  const { name, value, kind, tone } = field

  if (kind === 'link') {
    const href = sourceUrl(value)

    if (href)
      return (
        <Source href={href} label={(compact && field.shortValue) || name} />
      )
  }

  return (
    <span
      className="field-value"
      data-type={kind}
      data-tone={fieldColor(tone)}
      title={compact ? name + ' · ' + value : value}
    >
      <span>{(compact && field.shortValue) || value}</span>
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
              <FieldValue field={field} compact={!full} />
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
