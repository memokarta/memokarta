import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Copy } from 'lucide-react'
import { IconButton } from '@/components/kit'
import { useText } from '@/lib/locale'
import { notify, warn } from '@/lib/notice'
import { LineButton, useLineNotes } from './LineNotes'
import { loadSyntax } from './syntax'
import './comparison.css'
import './syntax.css'

const lineHeight = 21

export function CodeBlockView({
  code,
  language = '',
  startLine,
}: {
  code: string
  language?: string
  startLine?: number
}) {
  const t = useText()
  const scrollbox = useRef<HTMLDivElement>(null)
  const discussion = useLineNotes()
  const target = discussion?.selected
  const [offset, scroll] = useState(0)
  const lines = useMemo(
    () => (code ? code.replaceAll('\r\n', '\n').split('\n') : []),
    [code],
  )
  const { data: highlight } = useQuery({
    queryKey: ['syntax', 'language', language],
    queryFn: () => loadSyntax(language),
    staleTime: Infinity,
  })
  const tokens = useMemo(() => highlight?.(code), [highlight, code])
  const windowed = lines.length > 300
  const start = windowed ? Math.max(0, Math.floor(offset / lineHeight) - 16) : 0
  const visible = windowed ? lines.slice(start, start + 80) : lines

  useEffect(() => {
    if (
      !target ||
      target.target !== 'text' ||
      startLine === undefined ||
      !windowed ||
      !scrollbox.current
    )
      return

    const index = target.line - startLine

    if (index >= 0 && index < lines.length) {
      scrollbox.current.scrollTop = Math.max(0, index - 4) * lineHeight
    }
  }, [target, startLine, lines.length, windowed])

  async function copy() {
    try {
      await navigator.clipboard.writeText(code)
      notify(t('Copied', 'Скопировано'))
    } catch {
      warn(t('Could not copy the text.', 'Не удалось скопировать текст.'))
    }
  }

  return (
    <section className="code-block">
      <div className="comparison-view">
        <div className="comparison-tools">
          <span className="code-block-lang">
            {language || t('Plain text', 'Обычный текст')}
          </span>
          <IconButton
            label={t('Copy code', 'Скопировать код')}
            onClick={() => void copy()}
          >
            <Copy />
          </IconButton>
        </div>
        {lines.length ? (
          <div
            ref={scrollbox}
            className="comparison-scroll"
            role="region"
            tabIndex={0}
            aria-label={t('Code block', 'Блок кода')}
            onScroll={
              windowed
                ? (event) => scroll(event.currentTarget.scrollTop)
                : undefined
            }
          >
            <pre
              style={{
                paddingTop: start * lineHeight,
                paddingBottom:
                  (lines.length - start - visible.length) * lineHeight,
              }}
            >
              {visible.map((line, index) => {
                const lineIndex = start + index
                const rowTokens = tokens?.[lineIndex]
                const sourceLine =
                  startLine !== undefined ? startLine + lineIndex : undefined

                return (
                  <span className="comparison-line" key={lineIndex}>
                    <span className="comparison-gutter" aria-hidden>
                      <span>{lineIndex + 1}</span>
                    </span>
                    <code>
                      {rowTokens?.map(({ content, color }, tokenIndex) => (
                        <span key={tokenIndex} style={{ color }}>
                          {content}
                        </span>
                      )) ?? line}
                    </code>
                    {sourceLine !== undefined && (
                      <span className="comparison-markers">
                        <LineButton
                          target="text"
                          line={sourceLine}
                          quote={line}
                        />
                      </span>
                    )}
                  </span>
                )
              })}
            </pre>
          </div>
        ) : (
          <p className="comparison-empty">
            {t('Empty code block', 'Пустой блок кода')}
          </p>
        )}
      </div>
    </section>
  )
}
