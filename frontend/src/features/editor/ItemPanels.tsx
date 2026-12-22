import { useEffect, useState } from 'react'
import { equals } from '@bufbuild/protobuf'
import { useMutation, useQuery } from '@tanstack/react-query'
import {
  ArrowUpRight,
  Check,
  ChevronRight,
  Plus,
  RotateCcw,
  X,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { QueryPlaceholder } from '@/components/Shimmer'
import { IconButton } from '@/components/kit'
import { ContentSchema, type Item, type Content } from '@/gen/mind/v1/board_pb'
import { boardApi, rememberItem } from '@/lib/api'
import { notify, report, warn } from '@/lib/notice'
import { useText } from '@/lib/locale'
import { layoutKeys, layoutOptions, sourceUrl } from '../board/blocks'
import { layoutContent } from '../board/legacyLayouts'
import { LayoutEditor, SourceEditor } from './LayoutEditor'
import { TargetPicker } from './TargetPicker'
import { ComparisonEditor } from './ComparisonEditor'
import { FieldEditor } from './FieldEditor'
import { ListEditor } from './ListEditor'
import { colors, kinds, title, type Kind } from '../board/model'

export function RevisionList({
  id,
  version,
  editable,
  refresh,
}: {
  id: string
  version?: number
  editable: boolean
  refresh: () => void
}) {
  const t = useText()
  const revisions = useQuery({
    queryKey: ['history', id],
    queryFn: () => boardApi.getHistory({ id }),
    staleTime: 0,
  })

  const current = revisions.data?.revisions[0]?.version
  const { refetch } = revisions
  const restore = useMutation({
    mutationFn: (revisionId: string) =>
      boardApi.restore({ id, revisionId, version: current }),
    onSuccess() {
      refresh()
      void refetch()
    },
    onError: report,
  })

  useEffect(() => {
    if (version && current && version > current) void refetch()
  }, [version, current, refetch])

  if (!revisions.data) return <QueryPlaceholder query={revisions} />

  const date = new Intl.DateTimeFormat(t('en', 'ru'), {
    dateStyle: 'medium',
    timeStyle: 'short',
  })

  return (
    <ol className="revision-list">
      {revisions.data.revisions.map((revision, index) => (
        <li key={revision.id} className="between">
          <div className="min-w-0">
            <div className="row">
              <p className="truncate font-medium">
                {revision.actor} · v{revision.version}
              </p>
              {index === 0 && (
                <small className="revision-current">
                  {t('Current', 'Текущая')}
                </small>
              )}
            </div>
            <small>{date.format(revision.createdAt)}</small>
            {revision.preview && (
              <p className="hint line-clamp-2">{revision.preview}</p>
            )}
          </div>
          {editable && index > 0 && (
            <IconButton
              label={t('Restore', 'Восстановить')}
              disabled={restore.isPending || revisions.isFetching}
              aria-busy={restore.isPending && restore.variables === revision.id}
              onClick={() => {
                if (
                  confirm(
                    t(
                      'Restore this revision for everyone?',
                      'Восстановить эту версию для всех?',
                    ),
                  )
                ) {
                  restore.mutate(revision.id)
                }
              }}
            >
              <RotateCcw />
            </IconButton>
          )}
        </li>
      ))}
    </ol>
  )
}

function OpeningView({
  boardId,
  properties,
  change,
}: {
  boardId: string
  properties: Record<string, string>
  change: (patch: Record<string, string>) => void
}) {
  const t = useText()
  const query = useQuery({
    queryKey: ['board', boardId],
    queryFn: async () => (await boardApi.getBoard({ id: boardId })).board!,
  })

  if (!query.data) return <QueryPlaceholder query={query} />

  const placed = new Set(
    query.data.placements
      .filter((place) => !place.tabId)
      .map((place) => place.itemId),
  )
  const items = query.data.items.filter((item) => placed.has(item.id))
  const frames = items.filter((entry) => entry.kind === 'frame')

  return (
    <>
      {(frames.length > 0 || properties.start_frame_id) && (
        <label className="field">
          {t('Opening view', 'При открытии доски')}
          <select
            value={properties.start_frame_id || ''}
            onChange={(event) => change({ start_frame_id: event.target.value })}
          >
            <option value="">{t('Automatic', 'Автоматически')}</option>
            {frames.map((item) => (
              <option value={item.id} key={item.id}>
                {title(item, t)}
              </option>
            ))}
          </select>
        </label>
      )}
      {(items.length > 0 || properties.mobile_focus_id) && (
        <label className="field">
          {t('Opening view on phones', 'На телефоне')}
          <select
            value={properties.mobile_focus_id || ''}
            onChange={(event) =>
              change({ mobile_focus_id: event.target.value })
            }
          >
            <option value="">
              {t('Same as desktop', 'Как на компьютере')}
            </option>
            {items.map((item) => (
              <option value={item.id} key={item.id}>
                {title(item, t)}
              </option>
            ))}
          </select>
        </label>
      )}
    </>
  )
}

export function Details({
  item,
  boardId,
  workspaceId,
  refresh,
  editable,
}: {
  item: Item
  boardId: string
  workspaceId: string
  refresh: () => void
  editable: boolean
}) {
  const t = useText()
  const swatchNames = {
    paper: t('Paper', 'Бумага'),
    lemon: t('Lemon', 'Лимонный'),
    sky: t('Sky', 'Голубой'),
    lime: t('Lime', 'Салатовый'),
    coral: t('Coral', 'Коралловый'),
    rose: t('Rose', 'Розовый'),
    ink: t('Ink', 'Чернильный'),
  }
  const [initial] = useState(item.content!)
  const [presentation] = useState(() =>
    item.master ? initial : layoutContent(initial),
  )
  const [draft, setDraft] = useState(presentation)
  const [tags, setTags] = useState(draft.tags.join(', '))
  const [fields, setFields] = useState(Object.entries(draft.properties))
  const [saving, setSaving] = useState(false)
  const locked = Boolean(item.master)
  const properties = Object.fromEntries(fields)
  const layout = properties.display
  const composable =
    ['note', 'record'].includes(item.kind) ||
    ['summary', 'preview'].includes(layout) ||
    draft.fields.length > 0
  const supportsLayout = layoutOptions(item.kind).length > 0
  const list = ['tabs', 'list', 'columns'].includes(item.kind)
  const textLive = ['note', 'text', 'record', 'checklist', 'document'].includes(
    item.kind,
  )
  const structured = ['record', 'note', 'document', 'collection'].includes(
    item.kind,
  )

  function setProperties(patch: Record<string, string>) {
    const next = fields.filter(([key]) => !Object.hasOwn(patch, key))

    for (const [key, value] of Object.entries(patch)) {
      if (value) next.push([key, value])
    }

    setFields(next)
  }

  function set(key: keyof Content, value: string) {
    setDraft((before) => ({ ...before, [key]: value }))
  }

  async function save() {
    const diff = draft.diff

    if (
      diff &&
      !diff.before &&
      !diff.after &&
      (diff.language ||
        diff.title ||
        diff.badge ||
        diff.beforeLabel ||
        diff.afterLabel)
    ) {
      warn(
        t(
          'Enter text on at least one side.',
          'Введите текст хотя бы с одной стороны.',
        ),
      )

      return
    }

    const names = new Set(draft.fields.map((field) => field.name.trim()))

    if (names.has('') || names.size < draft.fields.length) {
      warn(
        t('Give each field a unique name.', 'Укажите разные названия полей.'),
      )

      return
    }

    if (
      draft.fields.some(
        (field) =>
          (field.kind === 'link' && !sourceUrl(field.value)) ||
          (field.sourceUrl && !sourceUrl(field.sourceUrl)) ||
          (field.sourceLabel && !field.sourceUrl),
      )
    ) {
      warn(t('Use web links for sources.', 'Укажите веб-ссылку на источник.'))

      return
    }

    setSaving(true)

    try {
      const current = (await boardApi.getItem({ id: item.id })).item!
      const latest = current.content!

      const expected = {
        ...initial,
        notes: latest.notes,
        title: latest.title,
        text: textLive ? latest.text : initial.text,
      }

      if (!equals(ContentSchema, expected, latest)) {
        warn(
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

      const preserveLayout =
        presentation !== initial &&
        equals(ContentSchema, presentation, {
          ...presentation,
          fields: draft.fields,
          composition: draft.composition,
          properties,
        })

      const { item: saved } = await boardApi.updateItem({
        id: item.id,
        version: current.version,
        content: {
          ...draft,
          fields: preserveLayout
            ? initial.fields
            : draft.fields.map((field) => ({
                ...field,
                name: field.name.trim(),
              })),
          composition: preserveLayout
            ? initial.composition
            : draft.composition.map((name) => name.trim()),
          title: latest.title,
          text: textLive ? latest.text : draft.text,
          properties: preserveLayout ? initial.properties : properties,
          tags: locked
            ? initial.tags
            : Array.from(
                new Set(
                  tags
                    .split(',')
                    .map((tag) => tag.trim())
                    .filter(Boolean),
                ),
              ),
        },
      })
      rememberItem(saved!, boardId)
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
      className="item-fields stack"
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
    >
      {editable && supportsLayout && !locked && (
        <LayoutEditor
          item={item}
          properties={properties}
          workspaceId={workspaceId}
          change={setProperties}
        />
      )}
      {editable && composable && (
        <FieldEditor draft={draft} locked={locked} change={setDraft} />
      )}
      {editable && item.kind === 'record' && (
        <ComparisonEditor
          value={draft.diff}
          change={(diff) => setDraft({ ...draft, diff })}
        />
      )}
      {item.kind === 'board' && editable && (
        <>
          <OpeningView
            boardId={item.id}
            properties={properties}
            change={setProperties}
          />
          <fieldset className="board-settings">
            <legend>{t('Pinned legend', 'Закреплённая легенда')}</legend>
            <TargetPicker
              workspaceId={workspaceId}
              exclude={item.id}
              label={t('Section list', 'Список разделов')}
              allowed={['list', 'columns']}
              value={properties.sections_id}
              change={(entry) =>
                setProperties({ sections_id: entry?.id ?? '' })
              }
            />
            <TargetPicker
              workspaceId={workspaceId}
              exclude={item.id}
              label={t('Legend card', 'Карточка легенды')}
              allowed={['record', 'note', 'derivative']}
              value={properties.legend_id}
              change={(entry) => setProperties({ legend_id: entry?.id ?? '' })}
            />
          </fieldset>
        </>
      )}
      {list && (
        <ListEditor
          workspaceId={workspaceId}
          item={item}
          editable={editable}
          draft={draft}
          change={setDraft}
        />
      )}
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
      {editable && !list && !['image', 'text'].includes(item.kind) && (
        <fieldset className="item-colors">
          <legend>{t('Card color', 'Цвет карточки')}</legend>
          <div className="swatches">
            {colors.map((color) => (
              <button
                key={color}
                type="button"
                data-color={color}
                className="swatch"
                aria-label={swatchNames[color]}
                aria-pressed={draft.color === color}
                onClick={() => set('color', color)}
              >
                {draft.color === color && <Check size={15} strokeWidth={2.6} />}
              </button>
            ))}
          </div>
        </fieldset>
      )}
      {!list && !locked && (
        <div className="row items-end">
          <label className="field flex-1">
            {layout === 'destination' &&
            !properties.board_id &&
            !properties.item_id
              ? t('Button URL', 'Адрес кнопки')
              : t('Source link', 'Источник')}
            <input
              type="url"
              placeholder="https://"
              value={draft.url}
              readOnly={!editable}
              onChange={(event) => set('url', event.target.value)}
            />
          </label>
          {item.content!.url && (
            <Button size="icon" variant="outline" asChild>
              <a
                aria-label={t('Open source', 'Открыть источник')}
                href={item.content!.url}
                target="_blank"
                rel="noreferrer"
              >
                <ArrowUpRight />
              </a>
            </Button>
          )}
        </div>
      )}
      {editable &&
        !locked &&
        supportsLayout &&
        draft.url &&
        layout !== 'destination' && (
          <SourceEditor properties={properties} change={setProperties} />
        )}
      {!locked && (
        <label className="field">
          {item.kind === 'collection'
            ? t(
                'Also include cards tagged with any of these tags',
                'Также показывать карточки с этими тегами',
              )
            : t('Tags', 'Теги')}
          <input
            value={tags}
            aria-label={t('Tags separated by commas', 'Теги через запятую')}
            placeholder={t('Separate with commas', 'Через запятую')}
            readOnly={!editable}
            onChange={(event) => setTags(event.target.value)}
          />
        </label>
      )}
      {structured && (
        <>
          {fields.map(([name, value], index) =>
            supportsLayout && layoutKeys.has(name) ? null : (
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
            ),
          )}
        </>
      )}
      {editable && (
        <div className="row flex-wrap">
          {structured && (!composable || fields.length > 0) && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setFields([...fields, ['', '']])}
            >
              <Plus />
              {t('Add property', 'Добавить свойство')}
            </Button>
          )}
          <Button
            type="submit"
            size="sm"
            className="ml-auto"
            disabled={saving}
            aria-busy={saving}
          >
            {t('Save details', 'Сохранить данные')}
          </Button>
        </div>
      )}
    </form>
  )
}

export function Backlinks({
  references,
  open,
}: {
  references: Item[]
  open: (item: Item) => void
}) {
  const t = useText()

  if (!references.length) {
    return (
      <p className="hint">
        {t('No backlinks yet.', 'Обратных ссылок пока нет.')}
      </p>
    )
  }

  return (
    <div className="backlink-list">
      {references.map((reference) => {
        const Icon = (kinds[reference.kind as Kind] ?? kinds.record).icon

        return (
          <button
            key={reference.id}
            className="row"
            onClick={() => open(reference)}
          >
            <Icon size={16} />
            <span className="truncate">
              {reference.kind === 'note' && !reference.content?.title
                ? reference.content?.text.split('\n')[0] || title(reference, t)
                : title(reference, t)}
            </span>
            <ChevronRight size={15} className="ml-auto" />
          </button>
        )
      })}
    </div>
  )
}
