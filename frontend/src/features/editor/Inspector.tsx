import { lazy, Suspense, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router'
import {
  ArrowUpRight,
  ChevronRight,
  History,
  Plus,
  RotateCcw,
  X,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { IconButton, Panel } from '@/components/kit'
import type { Item, Content } from '@/gen/mind/v1/board_pb'
import { boardApi, fileUrl, refreshBoard } from '@/lib/api'
import { describe, notify, report } from '@/lib/notice'
import { useText } from '@/lib/locale'
import { colors, kindName, title } from '../board/model'
import { Privacy, Sharing } from '../sharing/Sharing'
import { Collection } from './Collection'
import './editor.css'

const Body = lazy(() =>
  import('./Body').then((module) => ({ default: module.Body })),
)

type Props = {
  id: string
  boardId: string
  workspaceId: string
  editable: boolean
  close: () => void
  open: (item: Item) => void
  ask?: (excerpt: string) => void
}

function RevisionList({
  id,
  editable,
  refresh,
}: {
  id: string
  editable: boolean
  refresh: () => void
}) {
  const t = useText()
  const revisions = useQuery({
    queryKey: ['history', id],
    queryFn: () => boardApi.getHistory({ id }),
    staleTime: 0,
  })

  async function restore(revisionId: string) {
    if (
      !confirm(
        t(
          'Restore this revision for everyone?',
          'Восстановить эту версию для всех?',
        ),
      )
    )
      return

    await boardApi.restore({
      id,
      revisionId,
      version: revisions.data!.revisions[0].version,
    })
    await revisions.refetch()
    refresh()
  }

  return (
    <div className="stack">
      {revisions.data?.revisions.map((revision, index) => (
        <div key={revision.id} className="between">
          <div className="min-w-0">
            <p className="truncate font-medium">
              {revision.actor} · v{revision.version}
            </p>
            <small>{new Date(revision.createdAt).toLocaleString()}</small>
            <p className="hint line-clamp-2">{revision.preview}</p>
          </div>
          {editable && index > 0 && (
            <IconButton
              label={t('Restore', 'Восстановить')}
              onClick={() => void restore(revision.id).catch(report)}
            >
              <RotateCcw />
            </IconButton>
          )}
        </div>
      ))}
    </div>
  )
}

function Details({
  item,
  refresh,
  editable,
}: {
  item: Item
  refresh: () => void
  editable: boolean
}) {
  const t = useText()
  const [draft, setDraft] = useState(item.content!)
  const [tags, setTags] = useState(draft.tags.join(', '))
  const [fields, setFields] = useState(Object.entries(draft.properties))
  const [saving, setSaving] = useState(false)
  const textLive = ['note', 'text', 'record', 'checklist', 'document'].includes(
    item.kind,
  )
  const structured = ['record', 'note', 'document', 'collection'].includes(
    item.kind,
  )

  function set(key: keyof Content, value: string) {
    setDraft((before) => ({ ...before, [key]: value }))
  }

  async function save() {
    setSaving(true)

    try {
      const current = (await boardApi.getItem({ id: item.id })).item!
      const before = item.content!
      const latest = current.content!

      if (
        current.version !== item.version &&
        (before.title !== latest.title ||
          before.color !== latest.color ||
          before.url !== latest.url ||
          JSON.stringify(before.tags) !== JSON.stringify(latest.tags) ||
          JSON.stringify(before.properties) !==
            JSON.stringify(latest.properties) ||
          (!textLive && before.text !== latest.text))
      ) {
        notify(
          t(
            'The details changed. Reopen this card before saving.',
            'Данные изменились. Откройте карточку заново.',
          ),
        )
        return
      }

      const properties = Object.fromEntries(
        fields.filter(([key]) => key.trim()),
      )

      if (item.kind === 'shape')
        properties.shape = draft.properties.shape || 'ellipse'

      await boardApi.updateItem({
        id: item.id,
        version: current.version,
        content: {
          ...draft,
          text: textLive ? latest.text : draft.text,
          properties,
          tags: Array.from(
            new Set(
              tags
                .split(',')
                .map((tag) => tag.trim())
                .filter(Boolean),
            ),
          ),
        },
      })
      notify(t('Details saved', 'Данные сохранены'))
      refresh()
    } catch (error) {
      report(error)
    } finally {
      setSaving(false)
    }
  }

  return (
    <form
      className="stack"
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
    >
      <label className="field">
        {t('Title', 'Название')}
        <input
          value={draft.title}
          placeholder={kindName(item.kind, t)}
          readOnly={!editable}
          onChange={(event) => set('title', event.target.value)}
        />
      </label>
      {!textLive && ['bookmark', 'collection'].includes(item.kind) && (
        <label className="field">
          {t('Description', 'Описание')}
          <textarea
            value={draft.text}
            readOnly={!editable}
            onChange={(event) => set('text', event.target.value)}
          />
        </label>
      )}
      {item.kind === 'shape' && (
        <select
          aria-label={t('Shape', 'Фигура')}
          value={draft.properties.shape ?? 'ellipse'}
          disabled={!editable}
          onChange={(event) =>
            setDraft({ ...draft, properties: { shape: event.target.value } })
          }
        >
          <option value="ellipse">{t('Ellipse', 'Эллипс')}</option>
          <option value="rectangle">{t('Rectangle', 'Прямоугольник')}</option>
          <option value="diamond">{t('Diamond', 'Ромб')}</option>
        </select>
      )}
      {editable && !['image', 'text'].includes(item.kind) && (
        <div className="swatches">
          {colors.map((color) => (
            <button
              key={color}
              type="button"
              data-color={color}
              className="swatch"
              aria-label={color}
              aria-pressed={draft.color === color}
              onClick={() => set('color', color)}
            />
          ))}
        </div>
      )}
      <label className="field">
        {t('Source link', 'Источник')}
        <input
          type="url"
          placeholder="https://"
          value={draft.url}
          readOnly={!editable}
          onChange={(event) => set('url', event.target.value)}
        />
      </label>
      {item.content!.url && (
        <a
          className="row text-primary"
          href={item.content!.url}
          target="_blank"
          rel="noreferrer"
        >
          {t('Open source', 'Открыть источник')}
          <ArrowUpRight size={16} />
        </a>
      )}
      <label className="field">
        {item.kind === 'collection'
          ? t(
              'Also include cards tagged with any of these tags',
              'Также показывать карточки с этими тегами',
            )
          : t('Tags separated by commas', 'Теги через запятую')}
        <input
          value={tags}
          readOnly={!editable}
          onChange={(event) => setTags(event.target.value)}
        />
      </label>
      {structured && (
        <>
          {fields.map(([name, value], index) => (
            <div className="row" key={index}>
              <input
                aria-label={t('Property', 'Свойство')}
                placeholder={t('Property', 'Свойство')}
                value={name}
                onChange={(event) =>
                  setFields(
                    fields.map((entry, i) =>
                      i === index ? [event.target.value, value] : entry,
                    ),
                  )
                }
                readOnly={!editable}
              />
              <input
                aria-label={t('Value', 'Значение')}
                value={value}
                onChange={(event) =>
                  setFields(
                    fields.map((entry, i) =>
                      i === index ? [name, event.target.value] : entry,
                    ),
                  )
                }
                readOnly={!editable}
              />
              {editable && (
                <IconButton
                  type="button"
                  label={t('Remove property', 'Удалить свойство')}
                  onClick={() =>
                    setFields(fields.filter((_, i) => i !== index))
                  }
                >
                  <X />
                </IconButton>
              )}
            </div>
          ))}
          {editable && (
            <Button
              type="button"
              variant="outline"
              onClick={() => setFields([...fields, ['', '']])}
            >
              <Plus />
              {t('Add property', 'Добавить свойство')}
            </Button>
          )}
        </>
      )}
      {editable && (
        <Button type="submit" disabled={saving}>
          {t('Save details', 'Сохранить данные')}
        </Button>
      )}
    </form>
  )
}

export function Inspector({
  id,
  boardId,
  workspaceId,
  editable,
  close,
  open,
  ask,
}: Props) {
  const t = useText()
  const navigate = useNavigate()
  const [history, setHistory] = useState(false)
  const [generation, setGeneration] = useState(0)
  const query = useQuery({
    queryKey: ['item', id],
    queryFn: () => boardApi.getItem({ id }),
    staleTime: 0,
  })
  const item = query.error ? undefined : query.data?.item
  const rich = item?.kind === 'document' || item?.kind === 'collection'

  function refresh() {
    void query.refetch().then(() => setGeneration((value) => value + 1))
    void refreshBoard(boardId)
  }

  return (
    <Panel
      title={item ? title(item, t) : t('Details', 'Сведения')}
      close={close}
      className={rich ? 'edit-document' : ''}
    >
      {query.error ? (
        <p>{describe(query.error, t)}</p>
      ) : (
        item && (
          <>
            {item.kind === 'image' && (
              <img
                className="inspector-image"
                src={fileUrl(item.assetId)}
                alt={title(item, t)}
              />
            )}
            {item.assetId && (
              <a
                href={fileUrl(item.assetId)}
                download={item.content!.title}
                className="row text-primary"
              >
                {t('Download', 'Скачать')}
                <ArrowUpRight size={16} />
              </a>
            )}
            {item.kind === 'board' && id !== boardId && (
              <Button onClick={() => navigate('/b/' + id)}>
                {t('Open board', 'Открыть доску')}
                <ChevronRight />
              </Button>
            )}
            {['note', 'text', 'record', 'checklist', 'document'].includes(
              item.kind,
            ) && (
              <Suspense fallback={<p>…</p>}>
                <Body
                  key={generation}
                  item={item}
                  workspaceId={workspaceId}
                  state={query.data!.state}
                  editable={editable}
                  reload={refresh}
                />
              </Suspense>
            )}
            {editable && ask && (
              <Button
                variant="outline"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  const focus = document.activeElement
                  const selection =
                    focus instanceof HTMLTextAreaElement
                      ? focus.value.slice(
                          focus.selectionStart,
                          focus.selectionEnd,
                        )
                      : window.getSelection()?.toString()
                  ask(selection || '')
                }}
              >
                {t('Ask an agent', 'Задать вопрос агенту')}
              </Button>
            )}
            {item.kind === 'collection' && (
              <Collection
                item={item}
                workspaceId={workspaceId}
                editable={editable}
                open={open}
              />
            )}
            <details
              open={!rich && !['note', 'text', 'checklist'].includes(item.kind)}
            >
              <summary className="p-2 font-medium">
                {t('Card details', 'Сведения о карточке')}
              </summary>
              <div className="pt-4">
                <Details
                  key={generation}
                  item={item}
                  refresh={refresh}
                  editable={editable}
                />
              </div>
            </details>
            {query.data!.backlinks.length > 0 && (
              <>
                <hr className="rule" />
                <h3>{t('Referenced by', 'Обратные ссылки')}</h3>
                {query.data!.backlinks.map((reference) => (
                  <button
                    key={reference.id}
                    className="between"
                    onClick={() => open(reference)}
                  >
                    <span className="truncate">{title(reference, t)}</span>
                    <ChevronRight size={15} />
                  </button>
                ))}
              </>
            )}
            <hr className="rule" />
            {editable &&
              (item.canManage || ['board', 'document'].includes(item.kind)) && (
                <details>
                  <summary className="p-2 font-medium">
                    {t('Sharing and access', 'Доступ и ссылки')}
                  </summary>
                  <div className="stack mt-3">
                    {item.canManage && editable && (
                      <Privacy
                        item={item}
                        workspaceId={workspaceId}
                        changed={refresh}
                      />
                    )}
                    {editable && ['board', 'document'].includes(item.kind) && (
                      <Sharing item={item} />
                    )}
                  </div>
                </details>
              )}
            <Button variant="outline" onClick={() => setHistory(!history)}>
              <History />
              {t('Version history', 'История версий')}
            </Button>
            {history && (
              <RevisionList id={id} editable={editable} refresh={refresh} />
            )}
          </>
        )
      )}
    </Panel>
  )
}
