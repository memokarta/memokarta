import { useState, type FormEvent } from 'react'
import {
  BookmarkPlus,
  Check,
  Clock,
  MapPin,
  Pencil,
  Trash2,
  Type,
  X,
} from 'lucide-react'
import { useText } from '@/lib/locale'
import { warn } from '@/lib/notice'
import {
  ANNOTATION_COLORS,
  DEFAULT_ANNOTATION_COLOR,
  findActiveTimecode,
  formatTimeRange,
  formatTimecode,
  isPinAnnotation,
  isStrokeAnnotation,
  isTextAnnotation,
  parseTimecode,
  sortTimecodes,
  type MediaAnnotation,
  type TimecodeAnnotation,
} from '@/lib/annotations'

type PanelProps = {
  kind: 'image' | 'video'
  annotations: readonly MediaAnnotation[]
  editable: boolean
  currentTime: number
  selectedId?: string
  onSelect: (id: string | undefined) => void
  onSeek?: (time: number) => void
  onAdd: (annotation: MediaAnnotation) => void
  onUpdate: (id: string, patch: Partial<MediaAnnotation>) => void
  onRemove: (id: string) => void
  onClearStrokes?: () => void
  onClose: () => void
}

export function MediaAnnotationPanel({
  kind,
  annotations,
  editable,
  currentTime,
  selectedId,
  onSelect,
  onSeek,
  onAdd,
  onUpdate,
  onRemove,
  onClearStrokes,
  onClose,
}: PanelProps) {
  const t = useText()
  const [adding, setAdding] = useState(false)
  const [draftTime, setDraftTime] = useState(() => formatTimecode(currentTime))
  const [draftEnd, setDraftEnd] = useState('')
  const [draftText, setDraftText] = useState('')
  const [draftColor, setDraftColor] = useState(DEFAULT_ANNOTATION_COLOR)

  const [editingId, setEditingId] = useState<string | null>(null)
  const [editTime, setEditTime] = useState('')
  const [editEnd, setEditEnd] = useState('')
  const [editText, setEditText] = useState('')
  const [editColor, setEditColor] = useState(DEFAULT_ANNOTATION_COLOR)

  const timecodes = sortTimecodes(annotations)
  const activeTimecodeId =
    kind === 'video' ? findActiveTimecode(timecodes, currentTime) : undefined
  const pins = annotations.filter(isPinAnnotation)
  const texts = annotations.filter(isTextAnnotation)
  const strokes = annotations.filter(isStrokeAnnotation)

  function openAddForm() {
    setAdding(true)
    setDraftTime(formatTimecode(currentTime))
    setDraftEnd('')
    setDraftText('')
  }

  function submitAdd(event: FormEvent) {
    event.preventDefault()

    const seconds = parseTimecode(draftTime)

    if (seconds === null) {
      warn(t('Enter a valid timecode like 1:24.', 'Введите таймкод, например 1:24.'))

      return
    }

    let endSeconds: number | undefined

    if (draftEnd.trim()) {
      const parsedEnd = parseTimecode(draftEnd)

      if (parsedEnd === null || parsedEnd <= seconds) {
        warn(
          t(
            'End time must be after start time.',
            'Время окончания должно быть больше начала.',
          ),
        )

        return
      }

      endSeconds = parsedEnd
    }

    const next: TimecodeAnnotation = {
      id: crypto.randomUUID(),
      type: 'timecode',
      time: seconds,
      ...(endSeconds !== undefined ? { endTime: endSeconds } : {}),
      text: draftText.trim(),
      color: draftColor,
      createdAt: Date.now(),
    }

    onAdd(next)
    setAdding(false)
    setDraftEnd('')
    setDraftText('')
  }

  function startEditTimecode(entry: TimecodeAnnotation) {
    setEditingId(entry.id)
    setEditTime(formatTimecode(entry.time))
    setEditEnd(entry.endTime !== undefined ? formatTimecode(entry.endTime) : '')
    setEditText(entry.text)
    setEditColor(entry.color || DEFAULT_ANNOTATION_COLOR)
  }

  function submitEditTimecode(event: FormEvent, id: string) {
    event.preventDefault()

    const seconds = parseTimecode(editTime)

    if (seconds === null) {
      warn(t('Enter a valid timecode like 1:24.', 'Введите таймкод, например 1:24.'))

      return
    }

    let endSeconds: number | undefined

    if (editEnd.trim()) {
      const parsedEnd = parseTimecode(editEnd)

      if (parsedEnd === null || parsedEnd <= seconds) {
        warn(
          t(
            'End time must be after start time.',
            'Время окончания должно быть больше начала.',
          ),
        )

        return
      }

      endSeconds = parsedEnd
    }

    onUpdate(id, {
      time: seconds,
      endTime: endSeconds,
      text: editText.trim(),
      color: editColor,
    })
    setEditingId(null)
  }

  return (
    <aside
      className="lightbox-panel"
      aria-label={
        kind === 'video'
          ? t('Timecodes', 'Таймкоды')
          : t('Annotations', 'Аннотации')
      }
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
    >
      <div className="lightbox-panel-head">
        <div className="lightbox-panel-title">
          {kind === 'video' ? <Clock size={16} /> : <MapPin size={16} />}
          <span>
            {kind === 'video'
              ? t('Timecodes', 'Таймкоды')
              : t('Annotations', 'Аннотации')}
          </span>
        </div>
        <div className="lightbox-panel-head-actions">
          {kind === 'video' && editable && !adding && (
            <button
              type="button"
              className="lightbox-panel-add"
              onClick={openAddForm}
            >
              <BookmarkPlus size={15} />
              <span className="tabular-nums">{formatTimecode(currentTime)}</span>
            </button>
          )}
          <button
            type="button"
            className="annotation-icon-btn"
            aria-label={t('Close panel', 'Закрыть панель')}
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </div>
      </div>

      <div className="lightbox-panel-body">
        {kind === 'video' ? (
          <>
            {adding && editable && (
              <form className="timecode-form" onSubmit={submitAdd}>
                <div className="timecode-form-row">
                  <div className="timecode-range-inputs">
                    <input
                      className="timecode-time-input tabular-nums"
                      aria-label={t('Start time', 'Начало')}
                      value={draftTime}
                      onChange={(event) => setDraftTime(event.target.value)}
                      placeholder="0:00"
                    />
                    <span className="timecode-dash" aria-hidden>-</span>
                    <input
                      className="timecode-time-input tabular-nums"
                      aria-label={t('End time (optional)', 'Конец (необязательно)')}
                      value={draftEnd}
                      onChange={(event) => setDraftEnd(event.target.value)}
                      placeholder={t('End', 'Конец')}
                    />
                  </div>
                </div>
                <div className="annotation-swatch-row">
                  {ANNOTATION_COLORS.map((swatch) => (
                    <button
                      key={swatch.id}
                      type="button"
                      className="annotation-swatch"
                      data-active={draftColor === swatch.hex || undefined}
                      style={{ backgroundColor: swatch.hex }}
                      aria-label={t(swatch.en, swatch.ru)}
                      onClick={() => setDraftColor(swatch.hex)}
                    />
                  ))}
                </div>
                <input
                  autoFocus
                  className="timecode-text-input"
                  aria-label={t('Label', 'Описание')}
                  placeholder={t('What happens here?', 'Что происходит здесь?')}
                  value={draftText}
                  onChange={(event) => setDraftText(event.target.value)}
                />
                <div className="timecode-form-actions">
                  <button
                    type="button"
                    className="timecode-btn-ghost"
                    onClick={() => setAdding(false)}
                  >
                    {t('Cancel', 'Отмена')}
                  </button>
                  <button type="submit" className="timecode-btn-primary">
                    {t('Add', 'Добавить')}
                  </button>
                </div>
              </form>
            )}

            {timecodes.length === 0 && !adding ? (
              <div className="lightbox-panel-empty">
                <p>
                  {t(
                    'No timecodes yet.',
                    'Таймкодов пока нет.',
                  )}
                </p>
                {editable && (
                  <button
                    type="button"
                    className="timecode-btn-primary"
                    onClick={openAddForm}
                  >
                    <BookmarkPlus size={15} />
                    {t('Add at', 'Добавить на')} {formatTimecode(currentTime)}
                  </button>
                )}
              </div>
            ) : (
              <ul className="timecode-list">
                {timecodes.map((entry) => {
                  const isEditing = editingId === entry.id

                  if (isEditing && editable) {
                    return (
                      <li key={entry.id} className="timecode-item-editing">
                        <form
                          className="timecode-form"
                          onSubmit={(event) => submitEditTimecode(event, entry.id)}
                        >
                          <div className="timecode-form-row">
                            <div className="timecode-range-inputs">
                              <input
                                className="timecode-time-input tabular-nums"
                                aria-label={t('Start time', 'Начало')}
                                value={editTime}
                                onChange={(event) => setEditTime(event.target.value)}
                              />
                              <span className="timecode-dash" aria-hidden>-</span>
                              <input
                                className="timecode-time-input tabular-nums"
                                aria-label={t('End time (optional)', 'Конец (необязательно)')}
                                placeholder={t('End', 'Конец')}
                                value={editEnd}
                                onChange={(event) => setEditEnd(event.target.value)}
                              />
                            </div>
                          </div>
                          <div className="annotation-swatch-row">
                            {ANNOTATION_COLORS.map((swatch) => (
                              <button
                                key={swatch.id}
                                type="button"
                                className="annotation-swatch"
                                data-active={editColor === swatch.hex || undefined}
                                style={{ backgroundColor: swatch.hex }}
                                aria-label={t(swatch.en, swatch.ru)}
                                onClick={() => setEditColor(swatch.hex)}
                              />
                            ))}
                          </div>
                          <input
                            autoFocus
                            className="timecode-text-input"
                            aria-label={t('Label', 'Описание')}
                            value={editText}
                            onChange={(event) => setEditText(event.target.value)}
                          />
                          <div className="timecode-form-actions">
                            <button
                              type="button"
                              className="timecode-btn-ghost"
                              onClick={() => setEditingId(null)}
                            >
                              {t('Cancel', 'Отмена')}
                            </button>
                            <button type="submit" className="timecode-btn-primary">
                              <Check size={14} />
                              {t('Save', 'Сохранить')}
                            </button>
                          </div>
                        </form>
                      </li>
                    )
                  }

                  return (
                    <li
                      key={entry.id}
                      className="timecode-item"
                      data-active={activeTimecodeId === entry.id || undefined}
                    >
                      <button
                        type="button"
                        className="timecode-jump"
                        onClick={() => onSeek?.(entry.time)}
                      >
                        <span
                          className="timecode-dot"
                          style={{
                            backgroundColor:
                              entry.color || DEFAULT_ANNOTATION_COLOR,
                          }}
                        />
                        <span className="timecode-badge tabular-nums">
                          {formatTimeRange(entry.time, entry.endTime)}
                        </span>
                        <span className="timecode-label">
                          {entry.text || t('Timecode', 'Таймкод')}
                        </span>
                      </button>
                      {editable && (
                        <div className="timecode-row-actions">
                          <button
                            type="button"
                            className="annotation-icon-btn"
                            aria-label={t('Edit timecode', 'Изменить таймкод')}
                            onClick={() => startEditTimecode(entry)}
                          >
                            <Pencil size={13} />
                          </button>
                          <button
                            type="button"
                            className="annotation-icon-btn annotation-icon-danger"
                            aria-label={t('Delete timecode', 'Удалить таймкод')}
                            onClick={() => onRemove(entry.id)}
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      )}
                    </li>
                  )
                })}
              </ul>
            )}
          </>
        ) : (
          <>
            {strokes.length > 0 && (
              <div className="annotation-summary-row">
                <span>
                  {t(
                    `${strokes.length} drawing${strokes.length === 1 ? '' : 's'}`,
                    `Рисунков: ${strokes.length}`,
                  )}
                </span>
                {editable && onClearStrokes && (
                  <button
                    type="button"
                    className="timecode-btn-ghost"
                    onClick={onClearStrokes}
                  >
                    {t('Clear drawings', 'Очистить рисунки')}
                  </button>
                )}
              </div>
            )}

            {pins.length === 0 && texts.length === 0 && strokes.length === 0 ? (
              <div className="lightbox-panel-empty">
                <p>
                  {editable
                    ? t(
                        'Use Draw (D), Text (T), or Pin (A) below to annotate this image.',
                        'Используйте Рисовать (D), Текст (T) или Метку (A) внизу, чтобы добавить аннотации.',
                      )
                    : t('No annotations yet.', 'Аннотаций пока нет.')}
                </p>
              </div>
            ) : (
              <ul className="timecode-list">
                {texts.map((entry) => (
                  <li
                    key={entry.id}
                    className="timecode-item"
                    data-active={selectedId === entry.id || undefined}
                  >
                    <button
                      type="button"
                      className="timecode-jump"
                      onClick={() => onSelect(entry.id)}
                    >
                      <span
                        className="annotation-list-num"
                        style={{
                          backgroundColor:
                            entry.color || DEFAULT_ANNOTATION_COLOR,
                        }}
                      >
                        <Type size={11} />
                      </span>
                      <span className="timecode-label">
                        {entry.text || t('Empty text', 'Пустой текст')}
                      </span>
                    </button>
                    {editable && (
                      <div className="timecode-row-actions">
                        <button
                          type="button"
                          className="annotation-icon-btn annotation-icon-danger"
                          aria-label={t('Delete text', 'Удалить текст')}
                          onClick={() => {
                            onRemove(entry.id)
                            if (selectedId === entry.id) onSelect(undefined)
                          }}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    )}
                  </li>
                ))}
                {pins.map((pin, idx) => (
                  <li
                    key={pin.id}
                    className="timecode-item"
                    data-active={selectedId === pin.id || undefined}
                  >
                    <button
                      type="button"
                      className="timecode-jump"
                      onClick={() => onSelect(pin.id)}
                    >
                      <span
                        className="annotation-list-num"
                        style={{
                          backgroundColor:
                            pin.color || DEFAULT_ANNOTATION_COLOR,
                        }}
                      >
                        {idx + 1}
                      </span>
                      <span className="timecode-label">
                        {pin.text || t('Empty note', 'Пустая заметка')}
                      </span>
                    </button>
                    {editable && (
                      <div className="timecode-row-actions">
                        <button
                          type="button"
                          className="annotation-icon-btn annotation-icon-danger"
                          aria-label={t('Delete annotation', 'Удалить аннотацию')}
                          onClick={() => {
                            onRemove(pin.id)
                            if (selectedId === pin.id) onSelect(undefined)
                          }}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </aside>
  )
}
