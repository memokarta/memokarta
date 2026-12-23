import { useMemo } from 'react'
import { parseUnifiedDiff } from '../editor/comparison'
import { hasFencedBlocks, parseFencedBlocks } from '../editor/fences'
import { MarkdownBlocks } from '../editor/markdown'

function DiffSnippet({ raw, language }: { raw: string; language: string }) {
  const parsed = useMemo(() => parseUnifiedDiff(raw), [raw])
  const preview = parsed.rows.slice(0, 6)

  return (
    <div className="canvas-block canvas-diff">
      <div className="canvas-block-head">
        <span>{language || 'diff'}</span>
        <span className="canvas-diff-stats">
          {parsed.added > 0 && <b data-change="+">+{parsed.added}</b>}
          {parsed.removed > 0 && <b data-change="-">−{parsed.removed}</b>}
        </span>
      </div>
      {preview.length > 0 && (
        <pre>
          {preview.map((row, index) => (
            <span
              className="canvas-diff-line"
              data-change={row.sign === ' ' ? undefined : row.sign}
              key={index}
            >
              <b>{row.sign}</b>
              <code>{row.text}</code>
            </span>
          ))}
        </pre>
      )}
    </div>
  )
}

function CodeSnippet({ code, language }: { code: string; language: string }) {
  const preview = useMemo(
    () => (code ? code.replaceAll('\r\n', '\n').split('\n').slice(0, 6).join('\n') : ''),
    [code],
  )

  return (
    <div className="canvas-block canvas-code">
      {language && (
        <div className="canvas-block-head">
          <span>{language}</span>
        </div>
      )}
      <pre>
        <code>{preview}</code>
      </pre>
    </div>
  )
}

export function CanvasText({
  text,
  className,
}: {
  text: string
  className?: string
}) {
  const fenced = hasFencedBlocks(text)
  const blocks = useMemo(
    () => (fenced ? parseFencedBlocks(text) : []),
    [fenced, text],
  )

  if (!fenced) {
    return <MarkdownBlocks text={text} className={className} />
  }

  return (
    <div className="canvas-blocks">
      {blocks.map((block) => {
        if (block.type === 'prose') {
          const content = block.lines
            .map((entry) => entry.text)
            .join('\n')
            .trim()

          return content ? (
            <MarkdownBlocks key={'p-' + block.startLine} text={content} />
          ) : null
        }

        if (block.type === 'code') {
          return (
            <CodeSnippet
              key={'c-' + block.startLine}
              code={block.code}
              language={block.language}
            />
          )
        }

        return (
          <DiffSnippet
            key={'d-' + block.startLine}
            raw={block.raw}
            language={block.language}
          />
        )
      })}
    </div>
  )
}
