import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Tabs } from 'radix-ui'
import { ArrowRight, Copy } from 'lucide-react'
import type { NoteAnchor, TextDiff } from '@/gen/mind/v1/board_pb'
import { IconButton } from '@/components/kit'
import { useText } from '@/lib/locale'
import { notify, warn } from '@/lib/notice'
import { compare, copyChanges, type CodeRow } from './comparison'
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
    if (!target || target.target === 'text' || !windowed || !scrollbox.current)
      return

    const side = target.target === 'before' ? 'before' : 'after'
    const index = rows.findIndex((row) => row[side] === target.line)

    if (index >= 0)
      scrollbox.current.scrollTop = Math.max(0, index - 4) * lineHeight
  }, [target, rows, windowed])

  function render(row: CodeRow) {
    const tokens =
      mode === 'before' || !row.after
        ? before?.[row.before! - 1]
        : after?.[row.after - 1]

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
            <span className="comparison-markers">
              {mode !== 'after' &&
                row.before &&
                (!row.after ||
                  mode === 'before' ||
                  discussion?.markers.has('before/' + row.before)) && (
                  <LineButton
                    target="before"
                    line={row.before}
                    quote={row.text}
                  />
                )}
              {mode !== 'before' && row.after && (
                <LineButton target="after" line={row.after} quote={row.text} />
              )}
            </span>
          </span>
        ))}
      </pre>
    </div>
  )
}

export default function TextComparison({ value }: { value: TextDiff }) {
  const t = useText()
  const anchor = useLineNotes()?.selected
  const [tab, show] = useState<{ mode: Mode; anchor?: NoteAnchor }>({
    mode: 'diff',
  })
  const follow = anchor && anchor !== tab.anchor && anchor.target !== 'text'
  const mode =
    follow && tab.mode !== 'diff' && anchor.target !== tab.mode
      ? 'diff'
      : tab.mode
  const { before, after, language } = value
  const { data: highlight } = useQuery({
    queryKey: ['syntax', 'language', language],
    queryFn: () => loadSyntax(language),
    staleTime: Infinity,
  })
  const { rows, added, removed, replaced } = useMemo(
    () => compare(before, after),
    [before, after],
  )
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
  const state = !before
    ? t('New', 'Новое')
    : !after
      ? t('Removed', 'Удалено')
      : !added && !removed
        ? t('Unchanged', 'Без изменений')
        : replaced
          ? t('Full replacement', 'Полная замена')
          : ''

  async function copy() {
    try {
      await navigator.clipboard.writeText(
        mode === 'diff' ? copyChanges(rows) : value[mode],
      )
      notify(t('Copied', 'Скопировано'))
    } catch {
      warn(t('Could not copy the text.', 'Не удалось скопировать текст.'))
    }
  }

  return (
    <section className="comparison">
      <div className="comparison-title">
        <h3>{value.title || t('Text comparison', 'Сравнение текста')}</h3>
        {value.badge && <span>{value.badge}</span>}
        {state && <small>{state}</small>}
      </div>
      {(value.beforeLabel || value.afterLabel) && (
        <div className="comparison-baseline">
          <span>{value.beforeLabel || labels.before}</span>
          <ArrowRight size={13} />
          <span>{value.afterLabel || labels.after}</span>
        </div>
      )}
      <Tabs.Root
        className="comparison-view"
        value={mode}
        onValueChange={(value) => show({ mode: value as Mode, anchor })}
      >
        <div className="comparison-tools">
          <Tabs.List aria-label={t('Versions', 'Версии')}>
            {(['diff', 'before', 'after'] as const).map((tab) => (
              <Tabs.Trigger key={tab} value={tab}>
                {labels[tab]}
              </Tabs.Trigger>
            ))}
          </Tabs.List>
          <div className="comparison-stats">
            <span>{language}</span>
            {added > 0 && <b data-change="+">+{added}</b>}
            {removed > 0 && <b data-change="-">−{removed}</b>}
          </div>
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
