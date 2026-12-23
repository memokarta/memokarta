import { useLayoutEffect, useRef, useState } from 'react'
import { useEditorState, type Editor } from '@tiptap/react'
import type { Node } from '@tiptap/pm/model'
import { LineButton, useLineNotes } from './LineNotes'

type Line = { position: number; line: number; quote: string }

// Match the plain-text projection used for content.text. Inline formatting
// and card references have positions in the editor but add no line breaks.
function documentLines(doc: Node) {
  const rows: Line[] = []

  function start(position: number) {
    rows.push({ position, line: rows.length + 1, quote: '' })
  }

  doc.descendants((node, pos) => {
    if (node.isTextblock) {
      if (rows.length === 1 && !rows[0].quote) rows.pop()

      start(pos + 1)
    } else if (node.type.name === 'hardBreak') {
      start(pos + 1)
    } else if (node.text && rows.length) {
      let position = pos

      node.text.split('\n').forEach((text, index) => {
        if (index) start(position)

        rows.at(-1)!.quote += text
        position += text.length + 1
      })
    }
  })

  return rows.length === 1 && !rows[0].quote ? [] : rows
}

export function DocumentMarkers({ editor }: { editor: Editor }) {
  const notes = useLineNotes()
  const layer = useRef<HTMLDivElement>(null)
  const [lines, render] = useState<(Line & { top: number })[]>([])
  const doc = useEditorState({
    editor,
    selector: ({ editor }) => editor.state.doc,
    equalityFn: Object.is,
  })
  const { markers, selected } = notes ?? {}

  useLayoutEffect(() => {
    if (!layer.current || !markers || editor.isDestroyed) return

    const area = layer.current
    const rows = documentLines(doc)
    let frame = 0

    function measure() {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        if (editor.isDestroyed || editor.state.doc !== doc) return

        const origin = area.getBoundingClientRect().top
        const caret = editor.state.selection.head
        const current =
          rows.length > 300
            ? rows.findLast((row) => row.position <= caret)
            : undefined

        render(
          rows.flatMap((row) => {
            if (
              rows.length > 300 &&
              row !== current &&
              row.line !== selected?.line &&
              !markers?.has('text/' + row.line)
            )
              return []

            try {
              const rect = editor.view.coordsAtPos(row.position)

              if (rect.top === 0 && rect.bottom === 0) return []

              return [{ ...row, top: (rect.top + rect.bottom) / 2 - origin }]
            } catch {
              return []
            }
          }),
        )
      })
    }

    const observer = new ResizeObserver(measure)

    observer.observe(editor.view.dom)
    measure()

    if (rows.length > 300) editor.on('selectionUpdate', measure)

    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      editor.off('selectionUpdate', measure)
    }
  }, [editor, doc, markers, selected])

  if (!notes) return null

  return (
    <div className="document-markers" ref={layer}>
      {lines.map(({ line, quote, top }) => (
        <div key={line} style={{ top }}>
          <LineButton target="text" line={line} quote={quote} />
        </div>
      ))}
    </div>
  )
}
