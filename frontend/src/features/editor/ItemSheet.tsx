import { useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router'
import {
  ArrowDownLeft,
  ArrowUpRight,
  ChevronDown,
  CloudCheck,
  Download,
  Eye,
  History,
  LockKeyhole,
  Maximize2,
  Minimize2,
  Share2,
  SlidersHorizontal,
  Users,
  X,
} from 'lucide-react'
import { AssetMedia } from '@/components/AssetMedia'
import { AssetImage } from '@/components/AssetImage'
import { MediaLightbox } from '@/components/MediaLightbox'
import { Shimmer } from '@/components/Shimmer'
import { ActionSnackbar } from '@/lib/notice'
import { IconButton, Modal } from '@/components/kit'
import { SheetTitle } from '@/components/ui/sheet'
import { Button } from '@/components/ui/button'
import type { Item } from '@/gen/mind/v1/board_pb'
import { fileUrl } from '@/lib/api'
import { useText } from '@/lib/locale'
import { isPreviewableMedia } from '@/lib/media'
import { kindName, kinds, title as itemTitle, type Kind } from '../board/model'
import { BlockSummary } from '../board/BlockFace'
import { ShareAccess } from '../sharing/Sharing'
import type { useLiveText } from './Body'
import { CardText } from './CardText'
import { Collection } from './Collection'
import { NotesPopover } from './CardNotes'
import { hasCardMarkdown } from './markdown'
import { LineNotes, NotedText } from './LineNotes'
import { useCardNotes } from './useCardNotes'
import type { InspectorProps, SheetControls } from './Inspector'
import { Backlinks, Details, RevisionList } from './ItemPanels'
import './item-sheet.css'

export type EditorProps = InspectorProps & {
  item: Item
  state: Uint8Array
  backlinks: Item[]
  refresh: () => void
  detailsKey: number
  controls: SheetControls
}

type Props = EditorProps & {
  live?: ReturnType<typeof useLiveText>
  focusBody?: () => void
  children?: ReactNode
  counter?: ReactNode
}

function SaveState({
  editable,
  live,
  title,
}: Pick<Props, 'editable' | 'live'> & {
  title: SheetControls['title']
}) {
  const t = useText()
  const pending = title.saving || live?.status === 'saving'

  if (title.error || live?.message || live?.status === 'offline') return null
  if (!live && editable && !pending) return null

  return (
    <div className="item-state" aria-busy={pending}>
      {!editable ? (
        <>
          <Eye />
          {t('View only', 'Только просмотр')}
        </>
      ) : pending ? (
        <Shimmer className="h-2 w-14" />
      ) : (
        <>
          <CloudCheck />
          {t('Saved', 'Сохранено')}
        </>
      )}
    </div>
  )
}

export function ItemSheet({
  item,
  boardItem,
  editable,
  workspaceId,
  boardId,
  controls,
  open,
  refresh,
  backlinks,
  detailsKey,
  initialNotes,
  live,
  focusBody,
  children,
  counter,
}: Props) {
  const t = useText()
  const navigate = useNavigate()
  const [previewing, setPreviewing] = useState(false)
  const { expanded, expand, sharing, share, section, show, title, dismiss } =
    controls
  const latest =
    boardItem && boardItem.version > item.version ? boardItem : item
  const enabled = live?.enabled ?? editable
  const discussion = useCardNotes({ item, boardId, initialNotes })
  const document = item.kind === 'document'
  const collection = item.kind === 'collection'
  const hasBody = !!live || collection
  const shareable = document || item.kind === 'board'
  const canShare = editable && (shareable || item.canManage)
  const shareLabel = document
    ? t('Share document', 'Поделиться документом')
    : shareable
      ? t('Share board', 'Поделиться доской')
      : t('Sharing and access', 'Доступ и ссылки')
  const Access = shareable
    ? Share2
    : item.visibility === 'private'
      ? LockKeyhole
      : Users
  const Icon = (kinds[item.kind as Kind] ?? kinds.record).icon
  const sections = [
    { id: 'details', label: t('Details', 'Сведения'), icon: SlidersHorizontal },
    { id: 'backlinks', label: t('Backlinks', 'Связи'), icon: ArrowDownLeft },
    { id: 'history', label: t('History', 'История'), icon: History },
  ] as const
  const details = (
    <Details
      key={detailsKey}
      workspaceId={workspaceId}
      boardId={boardId}
      item={item}
      editable={enabled}
      refresh={refresh}
    />
  )

  function follow(target: Item) {
    title.leave(() => open(target))
  }

  return (
    <>
      <header className="item-head">
        <div className="item-identity">
          <Icon aria-hidden />
          <SheetTitle>{kindName(item.kind, t)}</SheetTitle>
        </div>
        <SaveState editable={editable} live={live} title={title} />
        <div className="item-actions">
          {(enabled || discussion.notes.length > 0) && (
            <NotesPopover discussion={discussion} editable={enabled} />
          )}
          {canShare && (
            <Button
              size="sm"
              className={shareable ? 'item-share' : 'item-access'}
              variant={shareable ? 'default' : 'ghost'}
              aria-label={shareLabel}
              onClick={() => share(true)}
            >
              <Access />
              <span>
                {shareable ? t('Share', 'Поделиться') : t('Access', 'Доступ')}
              </span>
            </Button>
          )}
          {hasBody && (
            <IconButton
              className="item-expand"
              label={
                expanded
                  ? t('Exit full screen', 'Выйти из полноэкранного режима')
                  : t('Full screen', 'На весь экран')
              }
              onClick={() => expand(!expanded)}
            >
              {expanded ? <Minimize2 /> : <Maximize2 />}
            </IconButton>
          )}
          <IconButton label={t('Close', 'Закрыть')} onClick={dismiss}>
            <X />
          </IconButton>
        </div>
      </header>
      {(title.error || live?.message) && (
        <div className="item-alerts">
          {title.error && (
            <ActionSnackbar
              message={
                title.conflict
                  ? document
                    ? t(
                        'Someone else renamed this document.',
                        'Название документа изменилось.',
                      )
                    : t(
                        'Someone else renamed this card.',
                        'Название карточки изменилось.',
                      )
                  : t(
                      'Could not save your title.',
                      'Не удалось сохранить название.',
                    )
              }
            >
              <Button size="sm" variant="ghost" onClick={title.discard}>
                {t('Discard', 'Отменить')}
              </Button>
              <Button size="sm" onClick={title.retry}>
                {title.conflict
                  ? t('Keep mine', 'Оставить моё')
                  : t('Retry', 'Повторить')}
              </Button>
            </ActionSnackbar>
          )}
          {live?.message && (
            <ActionSnackbar message={live.message}>
              <Button size="sm" onClick={refresh}>
                {t('Reload', 'Обновить')}
              </Button>
            </ActionSnackbar>
          )}
        </div>
      )}
      <LineNotes
        value={{
          editable: enabled,
          selected: discussion.selected,
          markers: discussion.markers,
          select: discussion.showLine,
        }}
      >
        <div className="item-scroll">
          <div className="item-page">
            <div className="item-title" data-value={title.value}>
              <textarea
                aria-label={
                  document
                    ? t('Document title', 'Название документа')
                    : t('Title', 'Название')
                }
                placeholder={t('Untitled', 'Без названия')}
                rows={1}
                maxLength={256}
                readOnly={!enabled || !!item.master}
                value={title.value}
                onChange={(event) =>
                  title.edit(event.target.value.replace(/[\r\n]+/g, ' '))
                }
                onBlur={title.save}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                    event.preventDefault()

                    if (focusBody) focusBody()
                    else event.currentTarget.blur()
                  }
                }}
              />
            </div>
            {item.master && latest.content!.text &&
              (hasCardMarkdown(latest.content!.text) ? (
                <CardText value={latest.content!.text} />
              ) : (
                <NotedText value={latest.content!.text} />
              ))}
            <BlockSummary item={latest} />
            {children}
            {collection && (
              <Collection
                item={item}
                workspaceId={workspaceId}
                editable={editable}
                open={follow}
              />
            )}
            {!hasBody && (
              <div className="item-properties stack">
                <AssetMedia item={item} />
                {item.kind === 'image' && (
                  <button
                    type="button"
                    className="cursor-zoom-in border-0 bg-transparent p-0"
                    aria-label={t('Preview', 'Просмотр')}
                    onClick={() => setPreviewing(true)}
                  >
                    <AssetImage
                      className="inspector-image"
                      src={fileUrl(item.assetId)}
                      alt={itemTitle(item, t)}
                    />
                  </button>
                )}
                {item.assetId && (
                  <div className="row gap-2">
                    {isPreviewableMedia(item) && (
                      <Button
                        variant="outline"
                        className="flex-1"
                        onClick={() => setPreviewing(true)}
                      >
                        <Maximize2 />
                        {t('Preview', 'Просмотр')}
                      </Button>
                    )}
                    <Button variant="outline" className="flex-1" asChild>
                      <a
                        href={fileUrl(item.assetId)}
                        download={item.content!.title}
                      >
                        <Download />
                        {t('Download', 'Скачать')}
                      </a>
                    </Button>
                  </div>
                )}
                {previewing && isPreviewableMedia(item) && (
                  <MediaLightbox
                    items={[item]}
                    activeId={item.id}
                    boardId={boardId}
                    editable={enabled}
                    onChange={() => {}}
                    onClose={() => setPreviewing(false)}
                  />
                )}
                {item.kind === 'board' && item.id !== boardId && (
                  <Button
                    variant="outline"
                    onClick={() => title.leave(() => navigate('/b/' + item.id))}
                  >
                    <ArrowUpRight />
                    {t('Open board', 'Открыть доску')}
                  </Button>
                )}
                {details}
              </div>
            )}
          </div>
        </div>
      </LineNotes>
      <footer className="item-footer">
        <div className="item-tools">
          {sections.map(({ id, label, icon: Tool }) => {
            if (id === 'details' && !hasBody) return null

            return (
              <Button
                key={id}
                variant="ghost"
                size="sm"
                aria-label={
                  id === 'history'
                    ? t('Version history', 'История версий')
                    : label
                }
                aria-expanded={section === id}
                aria-controls="item-accessories"
                onClick={() => show(section === id ? undefined : id)}
              >
                <Tool />
                <span>{label}</span>
                {id === 'backlinks' && (
                  <span className="item-badge">{backlinks.length}</span>
                )}
                {id === section && <ChevronDown className="section-close" />}
              </Button>
            )
          })}
          {counter}
        </div>
        <div className="item-drawer" id="item-accessories" hidden={!section}>
          <div className="item-tools-inner stack">
            {hasBody && <div hidden={section !== 'details'}>{details}</div>}
            {section === 'backlinks' && (
              <Backlinks references={backlinks} open={follow} />
            )}
            {section === 'history' && (
              <RevisionList
                id={item.id}
                version={latest.version}
                editable={enabled && !title.saving && live?.status !== 'saving'}
                refresh={refresh}
              />
            )}
          </div>
        </div>
      </footer>
      {sharing && canShare && (
        <Modal title={shareLabel} close={() => share(false)}>
          <ShareAccess
            item={item}
            workspaceId={workspaceId}
            changed={refresh}
          />
        </Modal>
      )}
    </>
  )
}
