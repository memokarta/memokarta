import { memo, useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Link } from 'react-router'
import {
  Handle,
  NodeResizer,
  NodeResizeControl,
  ResizeControlVariant,
  Position,
  type Node,
  type NodeProps,
  type OnResizeEnd,
} from '@xyflow/react'
import {
  ArrowUpRight,
  Check,
  ChevronRight,
  Clock,
  FileText,
  GripVertical,
  Maximize2,
  Link2,
  LockKeyhole,
  MessageCircleWarning,
  Plus,
  Square,
} from 'lucide-react'
import { ContentLink } from '@/components/ContentLink'
import { MediaAnnotationOverlay } from '@/components/MediaAnnotationOverlay'
import type { Item, PanelTab, Placement } from '@/gen/mind/v1/board_pb'
import { AssetMedia } from '@/components/AssetMedia'
import { AssetImage } from '@/components/AssetImage'
import { Shimmer } from '@/components/Shimmer'
import { annotationCounts, parseAnnotations } from '@/lib/annotations'
import { dismiss, warn } from '@/lib/notice'
import type { CardEdit } from './projection'
import { InlineText } from '../editor/Body'
import { isGif, isPreviewableMedia, mediaKind } from '@/lib/media'
import { fileUrl } from '@/lib/api'
import { useText } from '@/lib/locale'
import { Lists, Tabs } from './NavigationBlocks'
import { TabView } from './TabView'
import { useItemHref } from './itemLocation'
import { BlockFace } from './BlockFace'
import { DocumentPreview } from './DocumentPreview'
import { CanvasText } from './CanvasText'
import { displayOf, type AutoPort, type coverGeometry, type Port, type Side } from './blocks'
import { kindName, kinds, type Kind, title, webLink } from './model'

export type CardNode = Node<
  {
    item: Item
    place: Placement
    editable: boolean
    editing?: CardEdit['field']
    update: (edit: CardEdit) => void
    finish: () => void
    share?: string
    highlight?: string
    ports?: Port[]
    autoPorts?: AutoPort[]
    cover?: ReturnType<typeof coverGeometry>
    maxHeight?: number
    currentTab?: string
    members?: string
    switchTab: (id: string) => void
    setTabs: (tabs: PanelTab[]) => void
    inspect: (item: Item) => void
    preview: (item: Item) => void
    resize: (place: Placement) => void
    branch: (place: Placement) => void
    toggle: (item: Item, index: number) => void
  },
  'card'
>

const handleSize = { width: 14, height: 14 }
// Fixed ports have no drag target. Anchor the line at the visible border.
const portSize = { width: 2, height: 2 }

const sidePosition: Record<Side, Position> = {
  left: Position.Left,
  right: Position.Right,
  top: Position.Top,
  bottom: Position.Bottom,
}

// The card geometry is known before React Flow measures the DOM.
export function cardHandles(
  width: number,
  height: number,
  ports: Port[] = [],
  autoPorts: AutoPort[] = [],
): CardNode['handles'] {
  const y = (height - handleSize.height) / 2
  const offset = handleSize.width / 2

  return [
    { type: 'target', position: Position.Left, x: -offset, y, ...handleSize },
    {
      type: 'source',
      position: Position.Right,
      x: width - offset,
      y,
      ...handleSize,
    },
    ...ports.map(({ id, type, offset: fraction }) => ({
      id,
      type,
      position: type === 'source' ? Position.Right : Position.Left,
      x: (type === 'source' ? width : 0) - portSize.width / 2,
      y: height * fraction - portSize.height / 2,
      ...portSize,
    })),
    ...autoPorts.map(({ id, type, side }) => ({
      id,
      type,
      position: sidePosition[side],
      x:
        side === 'left'
          ? -portSize.width / 2
          : side === 'right'
            ? width - portSize.width / 2
            : (width - portSize.width) / 2,
      y:
        side === 'top'
          ? -portSize.height / 2
          : side === 'bottom'
            ? height - portSize.height / 2
            : (height - portSize.height) / 2,
      ...portSize,
    })),
  ]
}

function Sketch({ path, box }: { path: string; box: string }) {
  return (
    <svg viewBox={box} preserveAspectRatio="none" width="100%" height="100%">
      <path
        d={path}
        fill="none"
        stroke="currentColor"
        strokeWidth="3"
        vectorEffect="non-scaling-stroke"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function InlineField({
  data,
  field,
}: {
  data: CardNode['data']
  field: 'title' | 'url'
}) {
  const t = useText()
  const { item, finish, update } = data
  const [before] = useState(item.content![field])
  const warning = useRef<number>(undefined)
  const link = field === 'url'

  function clearWarning() {
    if (!warning.current) return

    dismiss(warning.current)
    warning.current = undefined
  }

  function commit(value: string) {
    const next = value.trim()
    const url = link && next ? webLink(next) : undefined

    if (link && next && !url) {
      warning.current = warn(
        t('Enter a valid web link.', 'Введите корректную ссылку.'),
      )

      return
    }

    const after = url?.href ?? next

    if (before !== after) update({ id: item.id, field, before, after })

    finish()
  }

  return (
    <input
      autoFocus
      className="card-field nodrag nowheel nopan"
      aria-label={link ? 'URL' : t('Name', 'Название')}
      inputMode={link ? 'url' : 'text'}
      maxLength={link ? 4096 : 256}
      placeholder={
        link ? t('Paste a link', 'Вставьте ссылку') : kindName(item.kind, t)
      }
      enterKeyHint="done"
      defaultValue={before}
      onFocus={(event) => event.currentTarget.select()}
      onInput={clearWarning}
      onBlur={(event) => commit(event.currentTarget.value)}
      onDoubleClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        event.stopPropagation()

        if (event.nativeEvent.isComposing) return

        if (event.key === 'Escape') {
          event.preventDefault()
          clearWarning()
          finish()
        } else if (event.key === 'Enter') {
          event.preventDefault()
          commit(event.currentTarget.value)
        }
      }}
    />
  )
}

function ImageFace({
  item,
  src,
  label,
  heading,
  gif,
}: {
  item: Item
  src: string
  label: string
  heading: ReactNode
  gif: boolean
}) {
  const [playing, setPlaying] = useState(false)
  const figureRef = useRef<HTMLElement>(null)
  const [imgRatio, setImgRatio] = useState<number>()
  const [boxRatio, setBoxRatio] = useState<number>()
  const annotations = parseAnnotations(item).items
  const hasAnnotations = annotations.length > 0

  useEffect(() => {
    if (!hasAnnotations) return

    const el = figureRef.current

    if (!el || typeof ResizeObserver === 'undefined') return

    const update = () => {
      const rect = el.getBoundingClientRect()

      if (rect.width > 0 && rect.height > 0) {
        setBoxRatio(rect.width / rect.height)
      }
    }

    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)

    return () => observer.disconnect()
  }, [hasAnnotations])

  const stageStyle: CSSProperties | undefined =
    hasAnnotations && imgRatio && boxRatio
      ? imgRatio > boxRatio
        ? { width: '100%', height: 'auto', aspectRatio: String(imgRatio) }
        : { width: 'auto', height: '100%', aspectRatio: String(imgRatio) }
      : undefined

  return (
    <figure
      ref={figureRef}
      data-gif={gif || undefined}
      data-playing={(gif && playing) || undefined}
      onPointerEnter={
        gif
          ? (event) => {
              if (event.pointerType !== 'touch') setPlaying(true)
            }
          : undefined
      }
      onPointerLeave={
        gif
          ? (event) => {
              if (event.pointerType !== 'touch') setPlaying(false)
            }
          : undefined
      }
    >
      <div className="card-image-stage" style={stageStyle}>
        <AssetImage
          src={src}
          alt={label}
          loading="lazy"
          draggable={false}
          paused={gif && !playing}
          onLoad={(event) => {
            const img = event.currentTarget

            if (img.naturalWidth > 0 && img.naturalHeight > 0) {
              setImgRatio(img.naturalWidth / img.naturalHeight)
            }
          }}
        />
        {hasAnnotations && (
          <MediaAnnotationOverlay annotations={annotations} compact />
        )}
      </div>
      {gif && !playing && (
        <span className="media-gif-badge" aria-hidden>
          GIF
        </span>
      )}
      <figcaption className="truncate">{heading}</figcaption>
    </figure>
  )
}

function Face({ data }: Pick<NodeProps<CardNode>, 'data'>) {
  const t = useText()
  const { item, share, editable } = data
  const content = item.content!
  const label = title(item, t)
  const heading = data.editing === 'title'
    ? <InlineField data={data} field="title" />
    : label
  const { kind } = item
  const Icon = (kinds[kind as Kind] || kinds.record).icon

  if (!data.editing && displayOf(item)) {
    return <BlockFace item={item} share={share} />
  }

  const media = mediaKind(item)

  if (media) {
    const compact = data.place.height < 100
    const playable = data.place.width >= 190 && data.place.height >= 60
    const timecodeCount =
      media === 'video' ? annotationCounts(parseAnnotations(item)).timecodes : 0

    return (
      <div className="media-card" data-compact={compact || undefined}>
        {playable && <AssetMedia item={item} share={share} hoverPlay />}
        {timecodeCount > 0 && playable && (
          <span
            className="media-timecode-badge tabular-nums"
            title={t(`${timecodeCount} timecodes`, `Таймкодов: ${timecodeCount}`)}
          >
            <Clock size={11} aria-hidden />
            {timecodeCount}
          </span>
        )}
        <div className="media-caption">
          {editable && <GripVertical size={16} aria-hidden />}
          <button
            type="button"
            className="nodrag truncate"
            title={label}
            aria-label={label}
            onClick={(event) => {
              event.stopPropagation()
              data.inspect(item)
            }}
          >
            {compact && playable ? <Maximize2 size={16} /> : label}
          </button>
        </div>
      </div>
    )
  }

  switch (kind) {
    case 'tab_view':
      return <TabView data={data} />
    case 'tabs':
    case 'list':
    case 'columns': {
      if (data.editing) return <h3>{heading}</h3>

      if (!content.rows.length && !content.columns.length) {
        return (
          <button
            className="empty-block nodrag"
            disabled={!editable}
            onClick={() => data.inspect(item)}
          >
            <Icon size={17} />
            {content.title || (kind === 'tabs'
              ? t('Add a tab', 'Добавить вкладку')
              : kind === 'list'
                ? t('Add a row', 'Добавить строку')
                : t('Add a column', 'Добавить колонку'))}
          </button>
        )
      }

      return kind === 'tabs' ? (
        <Tabs item={item} shared={!!share} />
      ) : (
        <Lists item={item} shared={!!share} />
      )
    }
    case 'drawing':
      return (
        <Sketch path={content.properties.path} box={content.properties.box} />
      )
    case 'frame':
    case 'column':
      return (
        <h3 className="card-heading">
          <Icon size={15} />
          {heading}
        </h3>
      )
    case 'shape':
      return (
        <div
          className={'shape shape-' + (content.properties.shape || 'ellipse')}
        >
          {data.editing === 'title' ? heading : content.title}
        </div>
      )
    case 'text':
      return <div className="big-text">{content.text || heading}</div>
    case 'image':
      return (
        <ImageFace
          item={item}
          src={fileUrl(item.assetId, share)}
          label={label}
          heading={heading}
          gif={isGif(item)}
        />
      )
    case 'board':
      return (
        <>
          <div className="folder-icon">
            <span />
            <span />
            <span />
          </div>
          <div className="between mt-auto">
            <h3 className="truncate">{heading}</h3>
            <ChevronRight size={18} />
          </div>
        </>
      )
    case 'bookmark': {
      const url = content.url && new URL(content.url)
      const editing = data.editing === 'url'
      const subtitle = content.text || (url && (
        content.title && content.title !== url.hostname
          ? url.hostname
          : url.pathname !== '/' || url.search || url.hash
            ? url.href.slice(url.protocol.length + 2)
            : ''
      ))

      return (
        <div className="link-row">
          <span className="link-icon">
            <Link2 size={19} />
          </span>
          {editing ? (
            <InlineField data={data} field="url" />
          ) : url ? (
            <>
              <div className="min-w-0 flex-1">
                <h3 className="truncate">{content.title || url.hostname}</h3>
                {subtitle && <p className="truncate">{subtitle}</p>}
              </div>
              <ContentLink
                className="nodrag"
                href={content.url}
                aria-label={t('Visit link', 'Перейти по ссылке')}
              >
                <ArrowUpRight size={17} />
              </ContentLink>
            </>
          ) : editable ? (
            <button
              type="button"
              className="nodrag"
              onClick={() => data.inspect(item)}
            >
              {t('Paste a link', 'Вставьте ссылку')}
            </button>
          ) : (
            <span className="truncate">{label}</span>
          )}
        </div>
      )
    }
    case 'collection': {
      const preview = item.collection

      return (
        <>
          <div className="collection-heading row">
            <Icon size={17} />
            <h3 className="truncate">{heading}</h3>
            {preview && <span className="collection-count">{preview.count}</span>}
            {!share && (
              <button
                type="button"
                className="nodrag"
                aria-label={t('Open collection', 'Открыть коллекцию')}
                onClick={() => data.inspect(item)}
              >
                <ChevronRight size={17} />
              </button>
            )}
          </div>
          {share ? (
            content.text && <p>{content.text}</p>
          ) : !preview ? (
            <Shimmer className="h-4 w-3/5" />
          ) : preview.count ? (
            <ul className="collection-preview">
              {preview.entries.map((entry) => {
                const Entry = (kinds[entry.kind as Kind] ?? kinds.record).icon

                return (
                  <li key={entry.id}>
                    <span className="collection-mark" data-color={entry.color}>
                      <Entry size={13} />
                    </span>
                    <span className="truncate">
                      {entry.label || kindName(entry.kind, t)}
                    </span>
                  </li>
                )
              })}
            </ul>
          ) : (
            <span className="collection-empty">
              {t('No cards yet', 'Пока нет карточек')}
            </span>
          )}
        </>
      )
    }
    case 'checklist':
      return (
        <>
          <h3 className="truncate">{heading}</h3>
          {content.text
            .split('\n')
            .filter(Boolean)
            .map((line, i) => {
              const done = line.startsWith('[x] ')

              return (
                <button
                  key={i}
                  type="button"
                  className={
                    'row nodrag check-entry ' +
                    (done ? 'line-through opacity-60' : '')
                  }
                  disabled={!editable}
                  aria-pressed={done}
                  onClick={() => data.toggle(item, i)}
                >
                  {done ? <Check size={16} /> : <Square size={15} />}
                  <span className="truncate">
                    {line.replace(/^\[x\] /, '')}
                  </span>
                </button>
              )
            })}
        </>
      )
    case 'document':
      return (
        <>
          <div className="doc-stamp">
            <FileText size={22} />
          </div>
          <h3 className="truncate">{heading}</h3>
          {content.text ? (
            <DocumentPreview item={item} share={share} />
          ) : (
            <div className="doc-lines">
              <i />
              <i />
              <i />
              <i />
            </div>
          )}
        </>
      )
    default:
      return (
        <>
          {(content.title || !content.text) && (
            <h3 className="card-heading">
              {kind !== 'note' && <Icon size={17} />}
              <span className="truncate">{heading}</span>
            </h3>
          )}
          {content.text && <CanvasText text={content.text} share={share} />}
          {Object.entries(content.properties)
            .slice(0, 3)
            .map(([field, value]) => (
              <div key={field} className="between text-xs">
                <b className="truncate">{field}</b>
                <span className="truncate">{value}</span>
              </div>
            ))}
          {content.tags.length > 0 && (
            <div className="tags mt-auto">
              {content.tags.map((tag) => (
                <span key={tag}>{tag}</span>
              ))}
            </div>
          )}
        </>
      )
  }
}

function ActionBadge({ item }: { item: Item }) {
  const t = useText()
  const itemHref = useItemHref()
  const label = t('Open actions', 'Открытые задачи') + ' · ' + item.openActions

  return (
    <Link
      className="action-badge nodrag nopan"
      to={itemHref(item.id, true)}
      aria-label={label}
      title={label}
      onClick={(event) => event.stopPropagation()}
    >
      <MessageCircleWarning size={14} />
      {item.openActions}
    </Link>
  )
}

export const Card = memo(function Card({
  data,
  selected,
  isConnectable,
}: NodeProps<CardNode>) {
  const t = useText()
  const { item, place, editable } = data
  const [fresh] = useState(() => item.version === 0)
  const display = data.editing ? undefined : displayOf(item)
  const showControls = selected && editable && !data.editing
  const onResizeEnd = useCallback<OnResizeEnd>(
    (_, rect) => data.resize({ ...place, ...rect }),
    [data, place],
  )

  return (
    <>
      {showControls && (place.autoHeight ? (
        (['left', 'right'] as const).map((position) => (
          <NodeResizeControl
            key={position}
            position={position}
            variant={ResizeControlVariant.Line}
            minWidth={120}
            color="var(--blue)"
            onResizeEnd={onResizeEnd}
          />
        ))
      ) : (
        <NodeResizer
          color="var(--blue)"
          isVisible
          minWidth={place.tabs.length ? 240 : 62}
          minHeight={place.tabs.length ? 132 : display === 'destination' ? 32 : 42}
          onResizeEnd={onResizeEnd}
        />
      ))}
      <Handle
        type="target"
        position={Position.Left}
        style={handleSize}
        isConnectable={isConnectable}
      />
      <div
        id={place.tabId ? 'panel-card-' + place.id : undefined}
        className={'card-face kind-' + item.kind}
        data-color={item.content?.color || (display ? 'paper' : kinds[item.kind as Kind].color)}
        data-auto-height={place.autoHeight || undefined}
        data-capped={place.autoHeight && data.maxHeight ? 'true' : undefined}
        data-fresh={fresh || undefined}
        style={{
          '--peer': data.highlight,
          '--cover-header': data.cover && data.cover.header + 'px',
          '--cover-radius': data.cover && data.cover.radius + 'px',
          maxHeight: data.maxHeight,
        } as CSSProperties}
        data-display={display}
        data-peer={Boolean(data.highlight)}
        data-editing={!!data.editing}
        onDoubleClick={(event) => {
          const target = event.target as Element

          if (target.closest('button, a, input, textarea')) return

          if (!display && isPreviewableMedia(item)) {
            data.preview(item)
          } else {
            data.inspect(item)
          }
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && event.target === event.currentTarget) {
            data.inspect(item)
          }
        }}
      >
        {data.editing === 'text' ? (
          item.version ? (
            <InlineText id={item.id} finish={data.finish} />
          ) : (
            <div className="stack gap-3" aria-busy="true">
              <Shimmer className="h-3 w-2/3" />
              <Shimmer className="h-3 w-full" />
            </div>
          )
        ) : (
          <Face data={data} />
        )}
        {item.visibility !== 'workspace' && (
          <LockKeyhole className="card-lock" size={14} />
        )}
      </div>
      <Handle
        type="source"
        position={Position.Right}
        style={handleSize}
        isConnectable={isConnectable}
      />
      {(data.cover?.ports ?? data.ports)?.map(({ id, type, offset }) => (
        <Handle
          key={id}
          id={id}
          type={type}
          className="edge-port"
          position={type === 'source' ? Position.Right : Position.Left}
          style={{ ...portSize, top: offset * 100 + '%' }}
          isConnectable={false}
        />
      ))}
      {data.autoPorts?.map(({ id, type, side }) => (
        <Handle
          key={id}
          id={id}
          type={type}
          className="auto-port"
          position={sidePosition[side]}
          style={portSize}
          isConnectable={false}
        />
      ))}
      {!data.share && !data.editing && item.openActions > 0 && (
        <ActionBadge item={item} />
      )}
      {showControls && (
        <button
          className="branch nodrag"
          onClick={() => data.branch(place)}
          aria-label={t('Add branch', 'Добавить ветку')}
        >
          <Plus size={16} />
        </button>
      )}
    </>
  )
})
