import { createContext, use, useEffect, useRef, type ReactNode } from 'react'
import { MessageSquarePlus, MessageSquareText } from 'lucide-react'
import { create } from '@bufbuild/protobuf'
import { NoteAnchorSchema, type NoteAnchor } from '@/gen/mind/v1/board_pb'
import { useText } from '@/lib/locale'

type LineContext = {
  editable: boolean
  selected?: NoteAnchor
  markers: Map<string, 'info' | 'action' | 'resolved'>
  select: (anchor: NoteAnchor, element: HTMLButtonElement) => void
}

export const LineNotes = createContext<LineContext | null>(null)

export function useLineNotes() {
  return use(LineNotes)
}

export function lineKey(anchor: Pick<NoteAnchor, 'target' | 'line'>) {
  return anchor.target + '/' + anchor.line
}

export function useLineLabel() {
  const t = useText()

  return (anchor: Pick<NoteAnchor, 'target' | 'line'>) => {
    const prefix =
      anchor.target === 'before'
        ? t('Before', 'Было')
        : anchor.target === 'after'
          ? t('After', 'Стало')
          : t('Text', 'Текст')

    return prefix + ' · ' + t('Line ', 'Строка ') + anchor.line
  }
}

export function LineButton({
  target,
  line,
  quote,
}: {
  target: string
  line?: number
  quote: string
}) {
  const t = useText()
  const label = useLineLabel()
  const view = useLineNotes()
  const button = useRef<HTMLButtonElement>(null)
  const key = lineKey({ target, line: line ?? 0 })
  const marker = view?.markers.get(key)
  const active = view?.selected && lineKey(view.selected) === key

  useEffect(() => {
    if (active)
      button.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [active, view?.selected])

  if (!line || (!marker && !view?.editable)) {
    return null
  }

  const Icon = marker ? MessageSquareText : MessageSquarePlus
  const name = label({ target, line })
  const hint = marker
    ? t('View notes', 'Посмотреть заметки')
    : t('Add note', 'Добавить заметку')

  return (
    <button
      ref={button}
      type="button"
      className="line-note"
      data-marker={marker}
      aria-label={hint + ' · ' + name}
      aria-pressed={!!active}
      title={hint + ' · ' + name}
      aria-haspopup="dialog"
      onClick={(event) =>
        view?.select(
          create(NoteAnchorSchema, { target, line, quote }),
          event.currentTarget,
        )
      }
    >
      <Icon size={14} />
    </button>
  )
}

// Mirror the textarea's wrapping to align markers with logical lines. Group
// long runs of unmarked lines so a pasted file never creates thousands of buttons.
export function NotedText({
  value,
  children,
  caret,
}: {
  value: string
  children?: ReactNode
  caret?: number
}) {
  const view = useLineNotes()

  if (!view) return children

  const lines = value ? value.split('\n') : []
  const rows: ReactNode[] = []
  let start = 0

  function append(end: number) {
    if (start >= end) return

    rows.push(
      <div key={'lines-' + start}>
        {lines.slice(start, end).join('\n') + '\u200b'}
      </div>,
    )
  }

  lines.forEach((text, index) => {
    const line = index + 1

    if (
      lines.length > 300 &&
      line !== caret &&
      line !== view.selected?.line &&
      !view.markers.has('text/' + line)
    )
      return

    append(index)
    rows.push(
      <div className="note-line" key={line} data-caret={caret === line}>
        <LineButton target="text" line={line} quote={text} />
        <span>{text || '\u200b'}</span>
      </div>,
    )
    start = index + 1
  })

  append(lines.length)

  return (
    <div className="noted-text" data-review={!children}>
      <div className="note-mirror">{rows}</div>
      {children}
    </div>
  )
}
