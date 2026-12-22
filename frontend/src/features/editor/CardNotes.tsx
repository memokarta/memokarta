import { useState } from 'react'
import { Popover } from 'radix-ui'
import { create } from '@bufbuild/protobuf'
import {
  Check,
  CircleCheck,
  CircleDot,
  Info,
  Link2,
  MessageSquareText,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react'
import { IconButton } from '@/components/kit'
import { Button } from '@/components/ui/button'
import {
  CardNoteSchema,
  type CardNote,
  type NoteAnchor,
} from '@/gen/mind/v1/board_pb'
import { useText } from '@/lib/locale'
import { warn } from '@/lib/notice'
import { sourceUrl } from '../board/blocks'
import { Source } from '../board/Sources'
import { lineKey, useLineLabel } from './LineNotes'
import type { CardDiscussion } from './useCardNotes'
import './notes.css'

function Quote({ anchor, jump }: { anchor: NoteAnchor; jump?: () => void }) {
  const t = useText()
  const label = useLineLabel()
  const excerpt = (
    <>
      <b>
        {anchor.detached
          ? t('Earlier text', 'Предыдущий текст')
          : label(anchor)}
      </b>
      <span className="truncate">{anchor.quote}</span>
    </>
  )

  if (anchor.detached || !jump) {
    return <div className="note-quote">{excerpt}</div>
  }

  return (
    <button type="button" className="note-quote" onClick={jump}>
      {excerpt}
    </button>
  )
}

function NoteForm({
  discussion,
  previous,
  close,
}: {
  discussion: CardDiscussion
  previous?: CardNote
  close: () => void
}) {
  const t = useText()
  const { save, selected } = discussion
  const [draft, setDraft] = useState(
    () =>
      previous ??
      create(CardNoteSchema, {
        kind: 'info',
        anchor: selected,
      }),
  )
  const [citing, cite] = useState(Boolean(draft.sourceUrl || draft.attribution))

  function change(patch: Partial<CardNote>) {
    setDraft({ ...draft, ...patch })
  }

  return (
    <form
      className="note-form"
      onSubmit={(event) => {
        event.preventDefault()

        if (!draft.text.trim() || save.isPending) return

        if (
          (draft.sourceUrl || draft.sourceLabel) &&
          !sourceUrl(draft.sourceUrl)
        ) {
          warn(
            t(
              'Use a web link for the source.',
              'Укажите веб-ссылку на источник.',
            ),
          )

          return
        }

        const next = {
          ...draft,
          text: draft.text.trim(),
          attribution: draft.attribution.trim(),
          resolved: draft.kind === 'action' && draft.resolved,
        }

        save.mutate({ previous, next }, { onSuccess: close })
      }}
    >
      <div className="row">
        <div
          className="note-kinds"
          role="group"
          aria-label={t('Note type', 'Тип заметки')}
        >
          <button
            type="button"
            aria-pressed={draft.kind === 'info'}
            onClick={() => change({ kind: 'info' })}
          >
            <Info size={14} />
            {t('Info', 'Информация')}
          </button>
          <button
            type="button"
            aria-pressed={draft.kind === 'action'}
            onClick={() => change({ kind: 'action' })}
          >
            <CircleDot size={14} />
            {t('Action needed', 'Нужно сделать')}
          </button>
        </div>
        <IconButton
          className="ml-auto"
          type="button"
          label={t('Cancel note', 'Отменить заметку')}
          onClick={close}
        >
          <X />
        </IconButton>
      </div>
      {draft.anchor && (
        <div className="row">
          <Quote anchor={draft.anchor} />
          <IconButton
            type="button"
            label={t('Remove line reference', 'Убрать привязку к строке')}
            onClick={() => change({ anchor: undefined })}
          >
            <X />
          </IconButton>
        </div>
      )}
      <textarea
        autoFocus
        className="note-input"
        aria-label={t('Note text', 'Текст заметки')}
        placeholder={
          draft.kind === 'action'
            ? t('What needs to be done?', 'Что нужно сделать?')
            : t('Write a note…', 'Напишите заметку…')
        }
        rows={2}
        value={draft.text}
        onChange={(event) => change({ text: event.target.value })}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
            event.preventDefault()
            event.currentTarget.form?.requestSubmit()
          }
        }}
      />
      {citing && (
        <div className="note-source">
          <input
            aria-label={t('Attribution', 'Автор заметки')}
            placeholder={t('Name', 'Имя')}
            value={draft.attribution}
            onChange={(event) => change({ attribution: event.target.value })}
          />
          <input
            type="url"
            aria-label={t('Note source URL', 'Ссылка на источник заметки')}
            placeholder="https://"
            value={draft.sourceUrl}
            onChange={(event) => change({ sourceUrl: event.target.value })}
          />
          <input
            aria-label={t('Note source label', 'Подпись ссылки в заметке')}
            placeholder={t('Link label', 'Подпись ссылки')}
            value={draft.sourceLabel}
            onChange={(event) => change({ sourceLabel: event.target.value })}
          />
        </div>
      )}
      <div className="between">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => cite(!citing)}
          aria-expanded={citing}
        >
          <Link2 />
          {t('Name and source', 'Имя и источник')}
        </Button>
        <Button
          type="submit"
          size="sm"
          disabled={save.isPending || !draft.text.trim()}
        >
          <Check />
          {t('Save note', 'Сохранить заметку')}
        </Button>
      </div>
    </form>
  )
}

function CardNotes({
  discussion,
  editable,
}: {
  discussion: CardDiscussion
  editable: boolean
}) {
  const { notes, select, selected, save, open: show } = discussion
  const t = useText()
  const visible = selected
    ? notes.filter(
        ({ anchor }) =>
          anchor && !anchor.detached && lineKey(anchor) === lineKey(selected),
      )
    : notes
  const [edit, setEdit] = useState<CardNote | 'new' | undefined>(
    editable && !visible.length ? 'new' : undefined,
  )
  const [removing, remove] = useState('')
  const resolved = visible.filter((note) => note.resolved)
  const open = visible.filter((note) => !note.resolved)

  function entry(note: CardNote) {
    const action = note.kind === 'action'
    const Icon = note.resolved ? CircleCheck : action ? CircleDot : Info
    const source = sourceUrl(note.sourceUrl)

    return (
      <article
        className="card-note"
        key={note.id}
        data-kind={note.resolved ? 'resolved' : note.kind}
      >
        <div className="note-heading">
          <Icon size={15} />
          <strong>
            {note.resolved
              ? t('Resolved', 'Выполнено')
              : action
                ? t('Action needed', 'Нужно сделать')
                : t('Info', 'Информация')}
          </strong>
          {note.attribution && <span>{note.attribution}</span>}
          {source && (
            <Source
              href={source}
              label={note.sourceLabel || new URL(source).hostname}
            />
          )}
        </div>
        {note.anchor && (
          <Quote
            anchor={note.anchor}
            jump={() => {
              show(null)
              select(note.anchor)
            }}
          />
        )}
        <p>{note.text}</p>
        {editable && (
          <div className="note-actions">
            {action && (
              <Button
                variant="ghost"
                size="sm"
                disabled={save.isPending}
                onClick={() =>
                  save.mutate({
                    previous: note,
                    next: { ...note, resolved: !note.resolved },
                  })
                }
              >
                {note.resolved ? <RotateCcw /> : <Check />}
                {note.resolved
                  ? t('Reopen', 'Вернуть в работу')
                  : t('Resolve', 'Выполнено')}
              </Button>
            )}
            <IconButton
              label={t('Edit note', 'Изменить заметку')}
              onClick={() => setEdit(note)}
            >
              <Pencil />
            </IconButton>
            {removing === note.id ? (
              <>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={save.isPending}
                  onClick={() => save.mutate({ previous: note })}
                >
                  {t('Confirm removal', 'Удалить заметку')}
                </Button>
                <IconButton
                  label={t('Cancel', 'Отмена')}
                  onClick={() => remove('')}
                >
                  <X />
                </IconButton>
              </>
            ) : (
              <IconButton
                label={t('Remove note', 'Удалить заметку')}
                onClick={() => remove(note.id)}
              >
                <Trash2 />
              </IconButton>
            )}
          </div>
        )}
      </article>
    )
  }

  return (
    <section className="card-discussion">
      {edit && editable ? (
        <NoteForm
          discussion={discussion}
          previous={edit === 'new' ? undefined : edit}
          close={() => {
            setEdit(undefined)

            if (selected || !notes.length) show(null)

            select(undefined)
          }}
        />
      ) : (
        <>
          <div className="between">
            {selected ? (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  select(undefined)
                  show('card')
                }}
              >
                {t('All notes', 'Все заметки')} ({notes.length})
              </Button>
            ) : (
              <h3>
                {t('Notes', 'Заметки')} · {notes.length}
              </h3>
            )}
            <div className="row">
              {editable && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={save.isPending || notes.length >= 128}
                  onClick={() => setEdit('new')}
                >
                  <Plus />
                  {t('Add note', 'Добавить заметку')}
                </Button>
              )}
              <Popover.Close asChild>
                <IconButton label={t('Close notes', 'Закрыть заметки')}>
                  <X />
                </IconButton>
              </Popover.Close>
            </div>
          </div>
          {open.map(entry)}
          {resolved.length > 0 && (
            <details>
              <summary>
                {t('Resolved', 'Выполнено')} · {resolved.length}
              </summary>
              {resolved.map(entry)}
            </details>
          )}
        </>
      )}
    </section>
  )
}

export function NotesPopover({
  discussion,
  editable,
}: {
  discussion: CardDiscussion
  editable: boolean
}) {
  const t = useText()
  const { popup, open, notes, select, selected } = discussion
  const anchor = popup && popup !== 'card' ? popup : undefined
  const label = t('Notes', 'Заметки')

  return (
    <Popover.Root
      open={!!popup}
      onOpenChange={(visible) => {
        select(undefined)
        open(visible ? 'card' : null)
      }}
    >
      {anchor && <Popover.Anchor virtualRef={{ current: anchor }} />}
      <Popover.Trigger asChild>
        <Button
          className="item-notes-trigger"
          aria-label={label}
          title={label}
          variant="ghost"
          size="sm"
        >
          <MessageSquareText />
          {notes.length > 0 && <span>{notes.length}</span>}
        </Button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          className="notes-popover"
          aria-label={label}
          align="end"
          sideOffset={8}
          collisionPadding={10}
          onCloseAutoFocus={(event) => {
            if (anchor) event.preventDefault()
          }}
        >
          <CardNotes
            key={selected ? lineKey(selected) : 'all'}
            discussion={discussion}
            editable={editable}
          />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
