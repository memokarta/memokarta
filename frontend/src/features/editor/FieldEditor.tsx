import { useState } from 'react'
import { create } from '@bufbuild/protobuf'
import { ChevronRight, Eye, EyeOff, Link2, Plus, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/kit'
import {
  CardFieldSchema,
  type CardField,
  type Content,
} from '@/gen/mind/v1/board_pb'
import { useText } from '@/lib/locale'
import { visibleFields } from '../board/blocks'
import { fieldColor } from '../board/legacyLayouts'
import { RowActions } from './RowActions'

function EditValue({
  field,
  change,
}: {
  field: CardField
  change: (field: CardField) => void
}) {
  const t = useText()
  const [short, setShort] = useState(Boolean(field.shortValue))
  const [cite, setCite] = useState(Boolean(field.sourceUrl))
  const link = field.kind === 'link'

  function update(patch: Partial<CardField>) {
    change({ ...field, ...patch })
  }

  return (
    <div className="field-edit">
      <div className="row">
        <input
          autoFocus
          required
          aria-label={t('Field name', 'Название поля')}
          placeholder={t('Field name', 'Название поля')}
          value={field.name}
          onChange={(event) => update({ name: event.target.value })}
        />
        <select
          aria-label={t('Field type', 'Тип поля')}
          value={field.kind || 'text'}
          onChange={(event) => update({ kind: event.target.value })}
        >
          <option value="text">{t('Text', 'Текст')}</option>
          <option value="status">{t('Status', 'Статус')}</option>
          <option value="badge">{t('Badge', 'Метка')}</option>
          <option value="code">{t('Code', 'Код')}</option>
          <option value="link">{t('Web link', 'Веб-ссылка')}</option>
          <option value="solid">{t('Solid line', 'Сплошная линия')}</option>
          <option value="dashed">{t('Dashed line', 'Пунктирная линия')}</option>
        </select>
      </div>
      <div className="row">
        <input
          type={link ? 'url' : 'text'}
          required={link}
          aria-label={t('Field value', 'Значение поля')}
          value={field.value}
          placeholder={link ? 'https://' : t('Value', 'Значение')}
          onChange={(event) => update({ value: event.target.value })}
        />
        {!link && (
          <select
            aria-label={t('Field color', 'Цвет поля')}
            value={fieldColor(field.tone) || 'neutral'}
            onChange={(event) => update({ tone: event.target.value })}
          >
            <option value="neutral">{t('Default', 'Обычный')}</option>
            <option value="green">{t('Green', 'Зелёный')}</option>
            <option value="blue">{t('Blue', 'Синий')}</option>
            <option value="red">{t('Red', 'Красный')}</option>
          </select>
        )}
      </div>
      {short && (
        <input
          aria-label={t('Short value on canvas', 'Краткое значение на холсте')}
          placeholder={t('Short value on canvas', 'Краткое значение на холсте')}
          value={field.shortValue}
          onChange={(event) => update({ shortValue: event.target.value })}
        />
      )}
      {cite && (
        <div className="row">
          <input
            type="url"
            aria-label={t('Citation URL', 'Ссылка на источник')}
            placeholder="https://"
            required
            value={field.sourceUrl}
            onChange={(event) => update({ sourceUrl: event.target.value })}
          />
          <input
            aria-label={t('Citation label', 'Подпись источника')}
            placeholder={t('Source name', 'Источник')}
            value={field.sourceLabel}
            onChange={(event) => update({ sourceLabel: event.target.value })}
          />
          <IconButton
            type="button"
            label={t('Remove citation', 'Убрать источник')}
            onClick={() => {
              update({ sourceUrl: '', sourceLabel: '' })
              setCite(false)
            }}
          >
            <X />
          </IconButton>
        </div>
      )}
      <div className="row flex-wrap">
        {!short && (
          <Button
            size="sm"
            type="button"
            variant="ghost"
            onClick={() => setShort(true)}
          >
            <Plus />
            {t('Short value', 'Краткое значение')}
          </Button>
        )}
        {!cite && (
          <Button
            className="self-start"
            size="sm"
            type="button"
            variant="ghost"
            onClick={() => setCite(true)}
          >
            <Link2 />
            {t('Cite a source', 'Указать источник')}
          </Button>
        )}
      </div>
    </div>
  )
}

type Row = { field: CardField; visible: boolean }

export function FieldEditor({
  draft,
  locked,
  change,
}: {
  draft: Content
  locked: boolean
  change: (content: Content) => void
}) {
  const t = useText()
  const [active, edit] = useState<number>()
  const [rows, setRows] = useState(() => {
    const visible = visibleFields(draft)
    const hidden = draft.fields.filter((field) => !visible.includes(field))

    return [
      ...visible.map((field) => ({ field, visible: true })),
      ...hidden.map((field) => ({ field, visible: false })),
    ]
  })
  const shown = rows.filter((row) => row.visible).length

  function commit(next: Row[]) {
    if (next.length && !next.some((row) => row.visible)) {
      next = next.map((row) => ({ ...row, visible: true }))
    }

    const visible = next.filter((row) => row.visible)
    const names = visible.map((row) => row.field.name)

    setRows(next)
    change({
      ...draft,
      fields: locked ? draft.fields : next.map((row) => row.field),
      composition: locked || names.length !== next.length ? names : [],
    })
  }

  function update(index: number, patch: Partial<Row>) {
    commit(rows.map((row, i) => (index === i ? { ...row, ...patch } : row)))
  }

  return (
    <section className="field-editor">
      <div className="between">
        <h3>{t('Fields on the card', 'Поля на карточке')}</h3>
        {!locked && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={rows.length >= 64}
            onClick={() => {
              edit(rows.length)
              commit([
                ...rows,
                { field: create(CardFieldSchema), visible: true },
              ])
            }}
          >
            <Plus />
            {t('Add field', 'Добавить поле')}
          </Button>
        )}
      </div>
      {rows.map(({ field, visible }, index) => {
        const name = field.name || t('New field', 'Новое поле')
        const expanded = active === index

        return (
          <div className="field-config" key={index}>
            <div className="row">
              <button
                type="button"
                disabled={locked}
                className="field-label"
                aria-expanded={expanded}
                onClick={() => edit(expanded ? undefined : index)}
              >
                {!locked && <ChevronRight size={14} />}
                <span className="truncate">{name}</span>
                {field.sourceUrl && <Link2 size={13} />}
              </button>
              <IconButton
                type="button"
                label={
                  visible
                    ? t('Hide field', 'Скрыть поле') + ' ' + name
                    : t('Show field', 'Показать поле') + ' ' + name
                }
                aria-pressed={visible}
                disabled={visible && shown === 1}
                onClick={() => update(index, { visible: !visible })}
              >
                {visible ? <Eye /> : <EyeOff />}
              </IconButton>
              <RowActions
                entries={rows}
                index={index}
                change={(next) => {
                  edit(undefined)
                  commit(next)
                }}
                remove={locked ? undefined : t('Remove field', 'Удалить поле')}
              />
            </div>
            {expanded && !locked && (
              <EditValue
                field={field}
                change={(field) => update(index, { field })}
              />
            )}
          </div>
        )
      })}
    </section>
  )
}
