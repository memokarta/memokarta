import { ArrowUpRight, ChevronRight, CopyCheck } from 'lucide-react'
import { Link } from 'react-router'
import { AssetImage } from '@/components/AssetImage'
import type { Item } from '@/gen/mind/v1/board_pb'
import { fileUrl } from '@/lib/api'
import { useText } from '@/lib/locale'
import { displayOf, sourceUrl, sources } from './blocks'
import { title } from './model'
import { Source, SourceLinks } from './Sources'
import { FieldValues } from './FieldValues'

type Fields = Record<string, string>

export function Status({ fields }: { fields: Fields }) {
  if (!fields.status) return null

  return (
    <span className="block-status" data-tone={fields.status_tone}>
      <span className="truncate">{fields.status}</span>
    </span>
  )
}

export function Method({ value }: { value: string }) {
  if (!value) return null

  return (
    <span className="block-method" data-method={value.toUpperCase()}>
      {value.toUpperCase()}
    </span>
  )
}

function RouteLabel({ fields, full }: { fields: Fields; full?: boolean }) {
  const path = fields.path || ''

  return (
    <span className="block-route">
      <Method value={fields.method} />
      <code className="truncate" title={path}>
        {full ? path : path.replace(/^\/api\/v\d+(?=\/)/, '')}
      </code>
    </span>
  )
}

export function MasterLink({ item }: { item: Item }) {
  const t = useText()

  if (!item.master) return null

  return (
    <Link
      to={'?item=' + encodeURIComponent(item.master.id)}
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
  const fields = item.content!.properties
  const route = display === 'endpoint' || display === 'preview'

  if (!display) return null

  return (
    <div className="block-summary-details">
      <MasterLink item={item} />
      {route && (fields.method || fields.path) && (
        <RouteLabel fields={fields} full />
      )}
      {display === 'composed' && <FieldValues content={item.content!} full />}
      {display !== 'composed' && <Status fields={fields} />}
      <SourceLinks item={item} />
      {display === 'endpoint' && item.content!.fields.length > 0 && (
        <details className="endpoint-notes">
          <summary>
            <ChevronRight size={14} />
            {t('Notes', 'Заметки')}
            <small>{item.content!.fields.length}</small>
          </summary>
          <FieldValues content={item.content!} full />
        </details>
      )}
    </div>
  )
}

function RouteLink({ fields, share }: { fields: Fields; share?: string }) {
  const url = sourceUrl(fields.api_url)
  const label = <RouteLabel fields={fields} />

  if (fields.api_id && !share) {
    return (
      <Link
        to={'?item=' + encodeURIComponent(fields.api_id)}
        className="block-api nodrag"
      >
        {label}
        <ChevronRight size={15} />
      </Link>
    )
  }

  if (url) {
    return (
      <a
        className="block-api nodrag"
        href={url}
        target="_blank"
        rel="noreferrer"
      >
        {label}
        <ArrowUpRight size={15} />
      </a>
    )
  }

  return <div className="block-api">{label}</div>
}

export function BlockFace({ item, share }: { item: Item; share?: string }) {
  const t = useText()
  const label = title(item, t)
  const content = item.content!
  const fields = content.properties
  const destination = '?item=' + item.id
  const source = sources(content)[0]

  switch (displayOf(item)) {
    case 'composed':
      return (
        <>
          {content.title && (
            <h3>
              {share ? label : (
                <Link to={destination} className="block-title nodrag">
                  <span className="truncate">{label}</span>
                  <ChevronRight size={15} />
                </Link>
              )}
            </h3>
          )}
          {content.text && <p className="line-clamp-3">{content.text}</p>}
          <FieldValues content={content} />
          {!share && <MasterLink item={item} />}
          {source && <Source {...source} />}
        </>
      )
    case 'destination': {
      const target = fields.board_id
        ? '/b/' + encodeURIComponent(fields.board_id)
        : fields.item_id && '?item=' + encodeURIComponent(fields.item_id)

      if (!target && source) {
        return (
          <a
            href={source.href}
            className="block-destination"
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
    case 'report':
    case 'endpoint':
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
          {fields.display === 'report' ? (
            <p className="block-summary line-clamp-2">
              {fields.summary || content.text}
            </p>
          ) : (
            <RouteLabel fields={fields} />
          )}
          <div className="between">
            <Status fields={fields} />
            {source && <Source {...source} />}
          </div>
          {!share && <MasterLink item={item} />}
        </>
      )
    case 'screen': {
      const image = (
        <AssetImage
          src={fileUrl(item.assetId, share)}
          alt={label}
          draggable={false}
        />
      )

      return (
        <>
          {source ? (
            <Source href={source.href} label={label} />
          ) : (
            <h3>{label}</h3>
          )}
          {share ? (
            image
          ) : (
            <Link to={destination} className="block-phone" draggable={false}>
              {image}
            </Link>
          )}
        </>
      )
    }
    case 'preview': {
      const position = /^\d{1,3}%$/.test(fields.image_position)
        ? fields.image_position
        : '3%'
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
              <Status fields={fields} />
            </div>
          </div>
          <RouteLink fields={fields} share={share} />
        </>
      )
    }
  }
}
