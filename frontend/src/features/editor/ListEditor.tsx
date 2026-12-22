import { useState } from 'react'
import { create } from '@bufbuild/protobuf'
import { ChevronRight, Link2, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  BlockColumnSchema,
  BlockRowSchema,
  type BlockRow,
  type Content,
  type Item,
} from '@/gen/mind/v1/board_pb'
import { useText } from '@/lib/locale'
import { title } from '../board/model'
import { Search } from '../search/Search'
import { RowActions } from './RowActions'

type Options = {
  workspaceId: string
  item: Item
  editable: boolean
}

function Entries({
  rows,
  change,
  item,
  workspaceId,
  editable,
}: Options & {
  rows: BlockRow[]
  change: (rows: BlockRow[]) => void
}) {
  const t = useText()
  const [choosing, choose] = useState<number>()
  const tabs = item.kind === 'tabs'

  function update(index: number, entry: Partial<BlockRow>) {
    change(rows.map((row, i) => index === i ? { ...row, ...entry } : row))
  }

  function link(target: Item) {
    if (choosing === undefined) return

    const label = rows[choosing]?.label || title(target, t)
    const row = create(BlockRowSchema, {
      label,
      boardId: target.kind === 'board' ? target.id : '',
      frameId: target.kind === 'frame' ? target.id : '',
      itemId: ['board', 'frame'].includes(target.kind) ? '' : target.id,
    })

    if (choosing < rows.length) update(choosing, row)
    else change([...rows, row])

    choose(undefined)
  }

  return (
    <>
      {rows.map((entry, index) => {
        const internal = entry.boardId || entry.itemId || entry.frameId

        return (
          <div className="list-entry" key={index}>
            <div className="row">
              <input
                required
                aria-label={tabs ? t('Tab name', 'Название вкладки') : t('Row label', 'Название строки')}
                placeholder={t('Label', 'Подпись')}
                value={entry.label}
                readOnly={!editable}
                onChange={(event) => update(index, { label: event.target.value })}
              />
              {editable && (
                <RowActions
                  entries={rows}
                  index={index}
                  change={change}
                  remove={tabs ? t('Remove tab', 'Удалить вкладку') : t('Remove row', 'Удалить строку')}
                />
              )}
            </div>
            <div className="row">
              {!internal && (
                <input
                  type="url"
                  aria-label={t('Web link', 'Веб-ссылка')}
                  placeholder={t('Optional web link', 'Веб-ссылка при необходимости')}
                  value={entry.url}
                  readOnly={!editable}
                  onChange={(event) => update(index, { url: event.target.value })}
                />
              )}
              {editable && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => choose(index)}
                >
                  <Link2 />
                  {internal
                    ? entry.boardId
                      ? t('Change board', 'Сменить доску')
                      : entry.frameId
                        ? t('Change frame', 'Сменить область')
                        : t('Change card', 'Сменить карточку')
                    : t('Link a card', 'На карточку')}
                </Button>
              )}
              {internal && !tabs && editable && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => update(index, { itemId: '', boardId: '', frameId: '' })}
                >
                  {t('Unlink', 'Отвязать')}
                </Button>
              )}
            </div>
          </div>
        )
      })}
      {editable && (
        <Button
          type="button"
          className="self-start"
          size="sm"
          variant="ghost"
          disabled={tabs && rows.length === 24}
          onClick={() => {
            if (tabs) choose(rows.length)
            else change([...rows, create(BlockRowSchema)])
          }}
        >
          <Plus />
          {tabs ? t('Add a tab', 'Добавить вкладку') : t('Add a row', 'Добавить строку')}
        </Button>
      )}
      {choosing !== undefined && (
        <Search
          workspaceId={workspaceId}
          exclude={item.id}
          allowedKinds={tabs ? ['board', 'frame'] : undefined}
          close={() => choose(undefined)}
          open={link}
        />
      )}
    </>
  )
}

export function ListEditor({
  draft,
  change,
  ...options
}: Options & {
  draft: Content
  change: (next: Content) => void
}) {
  const t = useText()
  const [expanded, expand] = useState<number>()

  if (options.item.kind !== 'columns') {
    return (
      <Entries
        {...options}
        rows={draft.rows}
        change={(rows) => change({ ...draft, rows })}
      />
    )
  }

  const { columns } = draft

  return (
    <div className="list-editor">
      {columns.map((column, index) => {
        function update(next: typeof column) {
          change({
            ...draft,
            columns: columns.map((entry, i) => index === i ? next : entry),
          })
        }

        return (
          <details key={index} open={expanded === index} className="list-column">
            <summary onClick={(event) => {
              event.preventDefault()
              expand(expanded === index ? undefined : index)
            }}>
              <ChevronRight size={16} />
              <span className="truncate">
                {column.title || t('New column', 'Новая колонка')}
              </span>
              <small>{column.rows.length}</small>
            </summary>
            <div className="row">
              <input
                aria-label={t('Column heading', 'Заголовок колонки')}
                placeholder={t('Column heading', 'Заголовок колонки')}
                value={column.title}
                readOnly={!options.editable}
                onChange={(event) => update({ ...column, title: event.target.value })}
              />
              {options.editable && (
                <RowActions
                  entries={columns}
                  index={index}
                  change={(columns) => change({ ...draft, columns })}
                  remove={t('Remove column', 'Удалить колонку')}
                />
              )}
            </div>
            <Entries
              {...options}
              rows={column.rows}
              change={(rows) => update({ ...column, rows })}
            />
          </details>
        )
      })}
      {options.editable && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={columns.length >= 8}
          onClick={() => {
            expand(columns.length)
            change({
              ...draft,
              columns: [...columns, create(BlockColumnSchema)],
            })
          }}
        >
          <Plus />
          {t('Add a column', 'Добавить колонку')}
        </Button>
      )}
    </div>
  )
}
