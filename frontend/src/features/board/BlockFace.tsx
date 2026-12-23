import { ArrowUpRight, ChevronRight, CopyCheck } from 'lucide-react'
import { Link } from 'react-router'
import { AssetImage } from '@/components/AssetImage'
import type { CardField, Content, Item } from '@/gen/mind/v1/board_pb'
import { fileUrl } from '@/lib/api'
import { useText } from '@/lib/locale'
import { displayOf, primarySource, sourceUrl, visibleFields } from './blocks'
import { useItemHref } from './itemLocation'
import { title } from './model'
import { Source, SourceLinks } from './Sources'
import { CanvasText } from './CanvasText'
import { FieldValue, FieldValues } from './FieldValues'

function InlineFields({ fields }: { fields: CardField[] }) {
  if (!fields.length) return null

  return (
    <div className="block-inline">
      {fields.map((field) => (
        <FieldValue key={field.name} field={field} compact />
      ))}
    </div>
  )
}

export function MasterLink({ item }: { item: Item }) {
  const t = useText()
  const itemHref = useItemHref()

  if (!item.master) return null

  return (
    <Link
      to={itemHref(item.master.id)}
      className="master-link nodrag"
      title={t('Open original card', 'Открыть исходную карточку')}
    >
      <CopyCheck size={14} />
      {t('Original', 'Оригинал')} · v{item.master.version}
    </Link>
  )
}

export function BlockSummary({ item }: { item: Item }) {
  const t = useText()
  const display = displayOf(item)
  const content = item.content!
  const visible = visibleFields(content)
  const extra = content.fields.filter((field) => !visible.includes(field))
  const links = extra.filter(
    (field) => field.kind === 'link' && !field.sourceUrl,
  )
  const hidden = extra.filter((field) => !links.includes(field))

  if (!display && !content.fields.length) return null

  return (
    <div className="block-summary-details">
      <MasterLink item={item} />
      <FieldValues content={{ ...content, fields: visible }} full />
      <SourceLinks content={content} links={links} />
      {hidden.length > 0 && (
        <details className="block-more-fields">
          <summary>
            <ChevronRight size={14} />
            {t('More fields', 'Другие поля')}
            <small>{hidden.length}</small>
          </summary>
          <FieldValues content={{ ...content, fields: hidden }} full />
        </details>
      )}
    </div>
  )
}

function PreviewLink({ content, share }: { content: Content; share?: string }) {
  const t = useText()
  const itemHref = useItemHref()
  const { item_id, board_id, link_url, link_label } = content.properties
  const url = sourceUrl(link_url)
  const destination = board_id
    ? '/b/' + encodeURIComponent(board_id)
    : item_id && itemHref(item_id)

  const details = visibleFields(content).filter(
    (field) => field.kind !== 'status' && field.kind !== 'link',
  )
  const label = link_label || t('Open link', 'Открыть ссылку')
  const body =
    details.length && !link_label ? (
      <InlineFields fields={details} />
    ) : (
      <span className="truncate">{label}</span>
    )

  if ((!destination || share) && !url) {
    return details.length ? <div className="block-action">{body}</div> : null
  }

  if (destination && !share) {
    return (
      <Link to={destination} className="block-action nodrag">
        {body}
        <ChevronRight size={15} />
      </Link>
    )
  }

  return (
    <a
      className="block-action nodrag"
      href={url}
      target="_blank"
      rel="noreferrer"
    >
      {body}
      <ArrowUpRight size={15} />
    </a>
  )
}

export function BlockFace({ item, share }: { item: Item; share?: string }) {
  const t = useText()
  const label = title(item, t)
  const content = item.content!
  const fields = content.properties
  const layout = displayOf(item)
  const visible = visibleFields(content)
  const status = visible.filter((field) => field.kind === 'status')
  const details = visible.filter((field) => field.kind !== 'status')
  const position = /^(100|[1-9]?\d)%$/.test(fields.image_position)
    ? fields.image_position
    : '0%'
  const itemHref = useItemHref()
  const destination = itemHref(item.id)
  const source = primarySource(content)

  switch (layout) {
    case 'composed':
      return (
        <>
          {content.title && (
            <h3>
              {share ? (
                label
              ) : (
                <Link to={destination} className="block-title nodrag">
                  <span className="truncate">{label}</span>
                  <ChevronRight size={15} />
                </Link>
              )}
            </h3>
          )}
          {content.text && (
            <CanvasText text={content.text} className="line-clamp-3" />
          )}
          <FieldValues content={content} />
          {!share && <MasterLink item={item} />}
          {source && <Source {...source} />}
        </>
      )
    case 'destination': {
      const target = fields.board_id
        ? '/b/' + encodeURIComponent(fields.board_id)
        : fields.item_id && itemHref(fields.item_id)

      if (!target && source) {
        return (
          <a
            href={source.href}
            className="block-destination"
            aria-current={fields.active === 'true' ? 'page' : undefined}
            target="_blank"
            rel="noreferrer"
            draggable={false}
            onClick={(event) => event.stopPropagation()}
          >
            <span className="truncate">{label}</span>
            <ArrowUpRight size={14} />
          </a>
        )
      }

      if (share || !target) return <span className="truncate">{label}</span>

      return (
        <Link
          to={target}
          className="block-destination"
          aria-current={fields.active === 'true' ? 'page' : undefined}
          draggable={false}
        >
          <span className="truncate">{label}</span>
        </Link>
      )
    }
    case 'summary':
    case 'compact':
      return (
        <>
          <h3>
            {share ? (
              label
            ) : (
              <Link to={destination} className="block-title nodrag">
                <span className="truncate">{label}</span>
                <ChevronRight size={16} />
              </Link>
            )}
          </h3>
          {(layout === 'summary' || !details.length) &&
            (fields.summary || content.text) &&
            (fields.summary ? (
              <p className="block-summary line-clamp-2">{fields.summary}</p>
            ) : (
              <CanvasText
                text={content.text}
                className="block-summary line-clamp-2"
              />
            ))}
          <InlineFields fields={details} />
          {(status.length > 0 || source) && (
            <div className="block-footer">
              <InlineFields fields={status} />
              {source && <Source {...source} />}
            </div>
          )}
          {!share && <MasterLink item={item} />}
        </>
      )
    case 'cover': {
      const image = (
        <AssetImage
          src={fileUrl(item.assetId, share)}
          alt={label}
          draggable={false}
          style={{ objectPosition: 'center ' + position }}
        />
      )

      return (
        <>
          {source ? <Source {...source} label={label} /> : <h3>{label}</h3>}
          {share ? (
            image
          ) : (
            <Link to={destination} className="block-cover" draggable={false}>
              {image}
            </Link>
          )}
        </>
      )
    }
    case 'preview': {
      const image = (
        <AssetImage
          src={fileUrl(item.assetId, share)}
          alt={label}
          draggable={false}
          style={{ objectPosition: 'center ' + position }}
        />
      )

      return (
        <>
          <div className="block-overview">
            {share ? (
              image
            ) : (
              <Link to={destination} draggable={false}>
                {image}
              </Link>
            )}
            <div className="min-w-0">
              {source && <Source {...source} />}
              <h3>
                {share ? (
                  label
                ) : (
                  <Link className="nodrag" to={destination}>
                    {label}
                  </Link>
                )}
              </h3>
              <InlineFields
                fields={visible.filter(
                  (field) =>
                    fields.link_label ||
                    field.kind === 'status' ||
                    field.kind === 'link',
                )}
              />
            </div>
          </div>
          <PreviewLink content={content} share={share} />
        </>
      )
    }
  }
}
