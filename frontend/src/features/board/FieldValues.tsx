import type { CardField, Content } from '@/gen/mind/v1/board_pb'
import { groupFieldRuns, sourceUrl, visibleFields } from './blocks'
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
        <Source
          href={href}
          icon="none"
          label={(compact && field.shortValue) || name}
        />
      )
  }

  return (
    <span
      className="field-value"
      data-type={kind}
      data-tone={tone}
      title={compact ? name + ' · ' + value : value}
    >
      <span>{(compact && field.shortValue) || value}</span>
    </span>
  )
}

function FieldPair({ field, full }: { field: CardField; full?: boolean }) {
  const href = sourceUrl(field.sourceUrl)
  const compact = ['solid', 'dashed', 'link'].includes(field.kind)
  const hiddenLabel = compact || (!full && field.kind === 'status')

  return (
    <div
      className="field-pair"
      data-kind={field.kind || 'text'}
      data-cited={href ? 'true' : undefined}
      data-compact-label={hiddenLabel ? 'true' : undefined}
    >
      <dt className={hiddenLabel ? 'sr-only' : undefined}>{field.name}</dt>
      <dd>
        <FieldValue field={field} compact={!full} />
      </dd>
      {href && (
        <dd className="field-citation">
          <Source
            href={href}
            icon="none"
            label={field.sourceLabel || new URL(href).hostname}
          />
        </dd>
      )}
    </div>
  )
}

export function FieldValues({
  content,
  fields: explicit,
  full,
}: {
  content: Content
  fields?: CardField[]
  full?: boolean
}) {
  const fields = explicit ?? (full ? content.fields : visibleFields(content))

  if (!fields.length) return null

  if (full) {
    return (
      <dl className="field-values" data-expanded={full}>
        {fields.map((field) => (
          <FieldPair key={field.name} field={field} full />
        ))}
      </dl>
    )
  }

  const runs = groupFieldRuns(fields)

  return (
    <dl className="field-values">
      {runs.map((run) =>
        run.kind === 'links' ? (
          <div
            className="field-link-group"
            key={'links-' + run.fields[0].name}
          >
            {run.fields.map((field) => (
              <FieldPair key={field.name} field={field} />
            ))}
          </div>
        ) : (
          <FieldPair key={run.field.name} field={run.field} />
        ),
      )}
    </dl>
  )
}
