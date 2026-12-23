import { lazy, Suspense, useMemo } from 'react'
import { Shimmer } from '@/components/Shimmer'
import { CodeBlockView } from './CodeBlockView'
import { parseFencedBlocks, type ProseLine } from './fences'
import { LineButton, useLineNotes } from './LineNotes'
import { InlineMarkdown, parseMarkdownLine } from './markdown'

const TextComparison = lazy(() => import('./TextComparison'))

function ProseLineContent({ text }: { text: string }) {
  const parsed = parseMarkdownLine(text)

  switch (parsed.type) {
    case 'blank':
      return <span>{'\u200b'}</span>
    case 'hr':
      return <hr className="md-hr" />
    case 'heading':
      return (
        <span className="md-heading" data-level={parsed.level}>
          <InlineMarkdown text={parsed.text} />
        </span>
      )
    case 'blockquote':
      return (
        <span className="md-quote-line">
          <InlineMarkdown text={parsed.text} />
        </span>
      )
    case 'ul':
      return (
        <span
          className="md-list-line"
          data-task={
            parsed.checked !== undefined ? String(parsed.checked) : undefined
          }
        >
          {parsed.checked !== undefined ? (
            <span className="md-task-box" aria-hidden="true">
              {parsed.checked ? '☑' : '☐'}
            </span>
          ) : (
            <span className="md-bullet" aria-hidden="true">
              •
            </span>
          )}
          <span>
            <InlineMarkdown text={parsed.text} />
          </span>
        </span>
      )
    case 'ol':
      return (
        <span className="md-list-line">
          <span className="md-ol-marker" aria-hidden="true">
            {parsed.marker}.
          </span>
          <span>
            <InlineMarkdown text={parsed.text} />
          </span>
        </span>
      )
    case 'text':
      return (
        <span>
          <InlineMarkdown text={parsed.text} />
        </span>
      )
  }
}

function ProseSegment({
  lines,
  trimStart,
  trimEnd,
  onEdit,
}: {
  lines: ProseLine[]
  trimStart: boolean
  trimEnd: boolean
  onEdit?: () => void
}) {
  const view = useLineNotes()

  function keepBlank(entry: ProseLine) {
    return (
      view?.selected?.line === entry.line ||
      view?.markers.has('text/' + entry.line)
    )
  }

  let start = 0
  let end = lines.length

  if (trimStart && start < end && !lines[start].text && !keepBlank(lines[start])) {
    start++
  }

  if (trimEnd && end > start && !lines[end - 1].text && !keepBlank(lines[end - 1])) {
    end--
  }

  const visible = lines.slice(start, end)

  if (!visible.length) return null

  return (
    <div
      className="card-prose"
      data-editable={Boolean(onEdit)}
      onClick={(event) => {
        if (!onEdit) return
        if (window.getSelection()?.toString()) return
        if ((event.target as Element).closest('button, a')) return

        onEdit()
      }}
    >
      {visible.map(({ line, text }) => (
        <div className="note-line" key={line}>
          <LineButton target="text" line={line} quote={text} />
          <ProseLineContent text={text} />
        </div>
      ))}
    </div>
  )
}

export function CardText({
  value,
  onEdit,
}: {
  value: string
  onEdit?: () => void
}) {
  const blocks = useMemo(() => parseFencedBlocks(value), [value])

  return (
    <div className="card-rich-text">
      {blocks.map((block, index) => {
        if (block.type === 'prose') {
          return (
            <ProseSegment
              key={'p-' + block.startLine}
              lines={block.lines}
              trimStart={index > 0}
              trimEnd={index < blocks.length - 1}
              onEdit={onEdit}
            />
          )
        }

        if (block.type === 'code') {
          return (
            <CodeBlockView
              key={'c-' + block.startLine}
              code={block.code}
              language={block.language}
              startLine={block.contentStartLine}
            />
          )
        }

        return (
          <Suspense
            key={'d-' + block.startLine}
            fallback={<Shimmer className="mb-4 h-44 w-full" />}
          >
            <TextComparison
              raw={block.raw}
              language={block.language}
              startLine={block.contentStartLine}
            />
          </Suspense>
        )
      })}
    </div>
  )
}
