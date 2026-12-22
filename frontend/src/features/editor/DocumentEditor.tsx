import { useMemo, useState } from 'react'
import { useEditorState, type Editor } from '@tiptap/react'
import {
  ArrowDownLeft,
  ChevronDown,
  CloudCheck,
  CloudOff,
  Eye,
  FileText,
  History,
  LoaderCircle,
  Maximize2,
  Minimize2,
  Share2,
  SlidersHorizontal,
  X,
} from 'lucide-react'
import { IconButton, Modal } from '@/components/kit'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { Button } from '@/components/ui/button'
import type { Item } from '@/gen/mind/v1/board_pb'
import { useText } from '@/lib/locale'
import { Privacy, Sharing } from '../sharing/Sharing'
import { useLiveText } from './Body'
import type { InspectorProps } from './Inspector'
import { Backlinks, Details, RevisionList } from './ItemPanels'
import { RichText, useRichEditor } from './RichText'
import { useDocumentTitle } from './useDocumentTitle'
import './document.css'

type Props = InspectorProps & {
  item: Item
  state: Uint8Array
  backlinks: Item[]
  refresh: () => void
  detailsKey: number
}

const russianPlurals = new Intl.PluralRules('ru')

function WordCount({ editor }: { editor: Editor }) {
  const t = useText()
  const doc = useEditorState({
    editor,
    selector: ({ editor }) => editor.state.doc,
    equalityFn: Object.is,
  })
  const count = useMemo(() => {
    const text = doc.textBetween(
      0,
      doc.content.size,
      ' ',
      ' ',
    )

    return text.match(/\S+/gu)?.length ?? 0
  }, [doc])
  const form = russianPlurals.select(count)
  const russian = form === 'one' ? 'слово' : form === 'few' ? 'слова' : 'слов'

  return (
    <span className="document-count">
      {count.toLocaleString(t('en', 'ru'))}{' '}
      {t(count === 1 ? 'word' : 'words', russian)}
    </span>
  )
}

type Section = 'details' | 'backlinks' | 'history'

export default function DocumentEditor({
  item,
  boardItem,
  state,
  editable,
  workspaceId,
  boardId,
  close,
  open,
  refresh,
  backlinks,
  detailsKey,
}: Props) {
  const t = useText()
  const [expanded, expand] = useState(false)
  const [sharing, share] = useState(false)
  const [section, show] = useState<Section>()
  const { doc, status, message, enabled } = useLiveText({
    item,
    state,
    editable,
  })
  const editor = useRichEditor(doc, enabled)
  const latest =
    boardItem && boardItem.version > item.version ? boardItem : item
  const title = useDocumentTitle(latest, boardId)
  const saving = status === 'saving' || title.saving
  const offline = status === 'offline'
  const sections = [
    {
      id: 'details',
      label: t('Details', 'Сведения'),
      icon: SlidersHorizontal,
    },
    {
      id: 'backlinks',
      label: t('Backlinks', 'Связи'),
      icon: ArrowDownLeft,
    },
    {
      id: 'history',
      label: t('History', 'История'),
      icon: History,
    },
  ] as const

  function dismiss() {
    title.leave(close)
  }

  return (
    <Sheet
      open
      onOpenChange={(visible) => {
        if (!visible) dismiss()
      }}
    >
      <SheetContent
        className="document-sheet"
        data-expanded={expanded}
        aria-describedby={undefined}
        showCloseButton={false}
        onOpenAutoFocus={(event) => {
          if (editable) event.preventDefault()
        }}
        onEscapeKeyDown={(event) => {
          if (section) {
            event.preventDefault()
            show(undefined)
          } else if (expanded) {
            event.preventDefault()
            expand(false)
          }
        }}
      >
        <header className="document-head">
          <div className="document-identity">
            <FileText aria-hidden />
            <SheetTitle>{t('Document', 'Документ')}</SheetTitle>
          </div>
          <div className="document-state" role="status">
            {!editable ? (
              <>
                <Eye />
                {t('View only', 'Только просмотр')}
              </>
            ) : !enabled || offline || title.error ? (
              <>
                <CloudOff />
                {offline ? message : t('Not saved', 'Не сохранено')}
              </>
            ) : saving ? (
              <>
                <LoaderCircle className="animate-spin" />
                {t('Saving…', 'Сохранение…')}
              </>
            ) : (
              <>
                <CloudCheck />
                {message}
              </>
            )}
          </div>
          <div className="document-actions">
            {editable && (
              <Button
                size="sm"
                className="document-share"
                aria-label={t('Share document', 'Поделиться документом')}
                onClick={() => share(true)}
              >
                <Share2 />
                <span>{t('Share', 'Поделиться')}</span>
              </Button>
            )}
            <IconButton
              className="document-expand"
              label={
                expanded
                  ? t('Exit full screen', 'Выйти из полноэкранного режима')
                  : t('Full screen', 'На весь экран')
              }
              onClick={() => expand(!expanded)}
            >
              {expanded ? <Minimize2 /> : <Maximize2 />}
            </IconButton>
            <IconButton label={t('Close', 'Закрыть')} onClick={dismiss}>
              <X />
            </IconButton>
          </div>
        </header>
        {title.error && (
          <div className="document-warning" role="alert">
            <span>
              {title.conflict
                ? t(
                    'Someone else renamed this document.',
                    'Название документа изменилось.',
                  )
                : t(
                    'Could not save your title.',
                    'Не удалось сохранить название.',
                  )}
            </span>
            <Button size="sm" variant="outline" onClick={title.discard}>
              {t('Discard', 'Отменить')}
            </Button>
            <Button size="sm" onClick={title.retry}>
              {title.conflict
                ? t('Keep mine', 'Оставить моё')
                : t('Retry', 'Повторить')}
            </Button>
          </div>
        )}
        {editable && !enabled && (
          <div className="document-warning" role="alert">
            {message}
            <Button size="sm" variant="outline" onClick={refresh}>
              {t('Reload', 'Обновить')}
            </Button>
          </div>
        )}
        <div className="document-scroll">
          <div className="document-page">
            <div className="document-title" data-value={title.value}>
              <textarea
                aria-label={t('Document title', 'Название документа')}
                placeholder={t('Untitled', 'Без названия')}
                rows={1}
                maxLength={256}
                readOnly={!enabled}
                value={title.value}
                onChange={(event) =>
                  title.edit(event.target.value.replace(/[\r\n]+/g, ' '))
                }
                onBlur={title.save}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                    event.preventDefault()
                    editor?.commands.focus('start')
                  }
                }}
              />
            </div>
            {editor && (
              <RichText
                editor={editor}
                workspaceId={workspaceId}
                itemId={item.id}
              />
            )}
          </div>
        </div>
        <footer className="document-footer">
          <div className="document-tools">
            {sections.map(({ id, label, icon: Icon }) => (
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
                aria-controls="document-accessories"
                onClick={() => show(section === id ? undefined : id)}
              >
                <Icon />
                <span>{label}</span>
                {id === 'backlinks' && (
                  <span className="document-badge">{backlinks.length}</span>
                )}
                {id === section && <ChevronDown className="section-close" />}
              </Button>
            ))}
            {editor && <WordCount editor={editor} />}
          </div>
          <div
            className="document-drawer"
            id="document-accessories"
            hidden={!section}
          >
            <div className="document-tools-inner stack">
              <div hidden={section !== 'details'}>
                <Details
                  key={detailsKey}
                  item={item}
                  editable={enabled}
                  refresh={refresh}
                />
              </div>
              {section === 'backlinks' &&
                (backlinks.length ? (
                  <Backlinks
                    references={backlinks}
                    open={(target) => title.leave(() => open(target))}
                  />
                ) : (
                  <p className="hint">
                    {t('No backlinks yet.', 'Обратных ссылок пока нет.')}
                  </p>
                ))}
              {section === 'history' && (
                <RevisionList
                  id={item.id}
                  version={latest.version}
                  editable={enabled && !saving}
                  refresh={refresh}
                />
              )}
            </div>
          </div>
        </footer>
        {sharing && editable && (
          <Modal
            title={t('Share document', 'Доступ к документу')}
            close={() => share(false)}
          >
            {item.canManage && (
              <Privacy
                item={item}
                workspaceId={workspaceId}
                changed={refresh}
              />
            )}
            <Sharing item={item} />
          </Modal>
        )}
      </SheetContent>
    </Sheet>
  )
}
