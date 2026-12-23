import { lazy, Suspense, useMemo } from 'react'
import { Shimmer } from '@/components/Shimmer'
import { CodeBlockView } from './CodeBlockView'
import { parseFencedBlocks, type ProseLine } from './fences'
import { LineButton, useLineNotes } from './LineNotes'
import { hasMultiLineGfm, MarkdownView } from './markdown'

const TextComparison = lazy(() => import('./TextComparison'))

function ProseSegment({
  lines,
  trimStart,
  trimEnd,
  onEdit,
  share,
}: {
  lines: ProseLine[]
  trimStart: boolean
  trimEnd: boolean
  onEdit?: () => void
  share?: string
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

  if (
    trimStart &&
    start < end &&
    !lines[start].text &&
    !keepBlank(lines[start])
  ) {
    start++
  }

  if (
    trimEnd &&
    end > start &&
    !lines[end - 1].text &&
    !keepBlank(lines[end - 1])
  ) {
    end--
  }

  const visible = lines.slice(start, end)

  if (!visible.length) return null

  const combined = visible.map((entry) => entry.text).join('\n')
  const multiLineGfm = !view || hasMultiLineGfm(combined)

  return (
    <div
      className="card-prose"
      data-editable={Boolean(onEdit)}
      onClick={(event) => {
        if (!onEdit) return
        if (window.getSelection()?.toString()) return
        if ((event.target as Element).closest('button, a, summary, details')) {
          return
        }

        onEdit()
      }}
    >
      {multiLineGfm ? (
        <div className="note-line">
          <LineButton
            target="text"
            line={visible[0].line}
            quote={visible[0].text}
          />
          <MarkdownView text={combined} share={share} />
        </div>
      ) : (
        visible.map(({ line, text }) => (
          <div className="note-line" key={line}>
            <LineButton target="text" line={line} quote={text} />
            {text.trim() ? (
              <MarkdownView text={text} share={share} />
            ) : (
              <span>{'\u200b'}</span>
            )}
          </div>
        ))
      )}
    </div>
  )
}

export function CardText({
  value,
  onEdit,
  share,
}: {
  value: string
  onEdit?: () => void
  share?: string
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
              share={share}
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
