import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Tabs } from 'radix-ui'
import { ArrowRight, Copy, Pencil } from 'lucide-react'
import type { NoteAnchor } from '@/gen/mind/v1/board_pb'
import { IconButton } from '@/components/kit'
import { useText } from '@/lib/locale'
import { notify, warn } from '@/lib/notice'
import { copyChanges, parseUnifiedDiff, type CodeRow } from './comparison'
import { LineButton, useLineNotes } from './LineNotes'
import { loadSyntax, type Highlight } from './syntax'
import './comparison.css'
import './syntax.css'

type Mode = 'diff' | 'before' | 'after'
const lineHeight = 21

type Tokens = ReturnType<Highlight>

function CodeLines({
  rows,
  mode,
  before,
  after,
}: {
  rows: CodeRow[]
  mode: Mode
  before: Tokens
  after: Tokens
}) {
  const t = useText()
  const scrollbox = useRef<HTMLDivElement>(null)
  const discussion = useLineNotes()
  const target = discussion?.selected
  const [offset, scroll] = useState(0)
  const windowed = rows.length > 300
  const start = windowed ? Math.max(0, Math.floor(offset / lineHeight) - 16) : 0
  const visible = windowed ? rows.slice(start, start + 80) : rows

  useEffect(() => {
    if (!target || target.target !== 'text' || !windowed || !scrollbox.current)
      return

    const index = rows.findIndex((row) => row.sourceLine === target.line)

    if (index >= 0)
      scrollbox.current.scrollTop = Math.max(0, index - 4) * lineHeight
  }, [target, rows, windowed])

  function render(row: CodeRow) {
    const tokens =
      mode === 'before' || row.afterIndex === undefined
        ? row.beforeIndex !== undefined
          ? before?.[row.beforeIndex]
          : undefined
        : after?.[row.afterIndex]

    return (
      tokens?.map(({ content, color }, index) => (
        <span key={index} style={{ color }}>
          {content}
        </span>
      )) ?? row.text
    )
  }

  if (!rows.length) {
    return (
      <p className="comparison-empty">{t('Empty version', 'Пустая версия')}</p>
    )
  }

  return (
    <div
      ref={scrollbox}
      className="comparison-scroll"
      role="region"
      tabIndex={0}
      aria-label={t('Source text', 'Исходный текст')}
      onScroll={
        windowed ? (event) => scroll(event.currentTarget.scrollTop) : undefined
      }
    >
      <pre
        data-mode={mode}
        style={{
          paddingTop: start * lineHeight,
          paddingBottom: (rows.length - start - visible.length) * lineHeight,
        }}
      >
        {visible.map((row, index) => (
          <span
            className="comparison-line"
            data-change={mode === 'diff' ? row.sign : undefined}
            key={start + index}
          >
            <span className="comparison-gutter" aria-hidden>
              {mode !== 'after' && <span>{row.before}</span>}
              {mode !== 'before' && <span>{row.after}</span>}
              {mode === 'diff' && <b>{row.sign}</b>}
            </span>
            <code>{render(row)}</code>
            {row.sourceLine !== undefined && (
              <span className="comparison-markers">
                <LineButton
                  target="text"
                  line={row.sourceLine}
                  quote={row.rawLine ?? row.text}
                />
              </span>
            )}
          </span>
        ))}
      </pre>
    </div>
  )
}

export type TextComparisonProps = {
  raw: string
  language?: string
  startLine?: number
  onEdit?: () => void
}

export default function TextComparison({
  raw,
  language = '',
  startLine,
  onEdit,
}: TextComparisonProps) {
  const t = useText()
  const anchor = useLineNotes()?.selected
  const [tab, show] = useState<{ mode: Mode; anchor?: NoteAnchor }>({
    mode: 'diff',
  })
  const { rows, before, after, added, removed, beforeLabel, afterLabel } =
    useMemo(() => parseUnifiedDiff(raw, startLine), [raw, startLine])
  const anchoredRow = useMemo(
    () =>
      anchor?.target === 'text'
        ? rows.find((row) => row.sourceLine === anchor.line)
        : undefined,
    [anchor, rows],
  )
  const follow = anchor && anchor !== tab.anchor && !!anchoredRow
  const mode =
    follow &&
    ((tab.mode === 'before' && anchoredRow.before === undefined) ||
      (tab.mode === 'after' && anchoredRow.after === undefined))
      ? 'diff'
      : tab.mode
  const { data: highlight } = useQuery({
    queryKey: ['syntax', 'language', language],
    queryFn: () => loadSyntax(language),
    staleTime: Infinity,
  })
  // Highlight each complete version so unchanged lines retain their own context.
  const left = useMemo(() => highlight?.(before), [highlight, before])
  const right = useMemo(
    () => (before === after ? left : highlight?.(after)),
    [highlight, before, after, left],
  )
  const selected = useMemo(
    () =>
      mode === 'diff' ? rows : rows.filter((row) => row[mode] !== undefined),
    [rows, mode],
  )
  const labels = {
    diff: t('Diff', 'Изменения'),
    before: t('Before', 'Было'),
    after: t('After', 'Стало'),
  }
  const state =
    !rows.length
      ? ''
      : !before
        ? t('New', 'Новое')
        : !after
          ? t('Removed', 'Удалено')
          : !added && !removed
            ? t('Unchanged', 'Без изменений')
            : ''

  async function copy() {
    try {
      const value =
        mode === 'diff'
          ? copyChanges(rows)
          : mode === 'before'
            ? before
            : after

      await navigator.clipboard.writeText(value)
      notify(t('Copied', 'Скопировано'))
    } catch {
      warn(t('Could not copy the text.', 'Не удалось скопировать текст.'))
    }
  }

  return (
    <section className="comparison">
      {(beforeLabel || afterLabel || state) && (
        <div className="comparison-baseline">
          {(beforeLabel || afterLabel) && (
            <>
              <span>{beforeLabel || labels.before}</span>
              <ArrowRight size={13} />
              <span>{afterLabel || labels.after}</span>
            </>
          )}
          {state && <small>{state}</small>}
        </div>
      )}
      <Tabs.Root
        className="comparison-view"
        value={mode}
        onValueChange={(value) => show({ mode: value as Mode, anchor })}
      >
        <div className="comparison-tools">
          <Tabs.List aria-label={t('Versions', 'Версии')}>
            {(['diff', 'before', 'after'] as const).map((item) => (
              <Tabs.Trigger key={item} value={item}>
                {labels[item]}
              </Tabs.Trigger>
            ))}
          </Tabs.List>
          <div className="comparison-stats">
            <span>{language || 'diff'}</span>
            {added > 0 && <b data-change="+">+{added}</b>}
            {removed > 0 && <b data-change="-">−{removed}</b>}
          </div>
          {onEdit && (
            <IconButton
              label={t('Edit diff', 'Изменить сравнение')}
              onClick={onEdit}
            >
              <Pencil />
            </IconButton>
          )}
          <IconButton
            label={t('Copy text', 'Скопировать текст')}
            onClick={() => void copy()}
          >
            <Copy />
          </IconButton>
        </div>
        <Tabs.Content key={mode} value={mode}>
          <CodeLines rows={selected} mode={mode} before={left} after={right} />
        </Tabs.Content>
      </Tabs.Root>
    </section>
  )
}
