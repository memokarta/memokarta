import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import * as Y from 'yjs'
import type { Item } from '@/gen/mind/v1/board_pb'
import { boardApi } from '@/lib/api'
import { documentFrom } from '../editor/crdt'

type Run = { insert: unknown; attributes?: Record<string, unknown> }

function inline({ insert, attributes = {} }: Run, index: number) {
  if (typeof insert !== 'string') return null

  let value: ReactNode = insert

  if (attributes.code) value = <code className="md-code">{value}</code>
  if (attributes.bold) value = <strong>{value}</strong>
  if (attributes.italic) value = <em>{value}</em>
  if (attributes.strike) value = <s>{value}</s>
  if (attributes.highlight) value = <mark>{value}</mark>
  if (attributes.link || attributes.underline) value = <u>{value}</u>

  return <Fragment key={index}>{value}</Fragment>
}

// Render only known nodes, without mounting an editor or exposing arbitrary HTML.
function childrenOf(parent: Y.XmlFragment): ReactNode {
  return parent.toArray().map((node, index) => {
    if (node instanceof Y.XmlText) {
      return <Fragment key={index}>{node.toDelta().map(inline)}</Fragment>
    }

    if (!(node instanceof Y.XmlElement)) return null

    const body = childrenOf(node)

    switch (node.nodeName) {
      case 'paragraph': return <p key={index}>{body}</p>
      case 'heading': return <h3 key={index}>{body}</h3>
      case 'blockquote': return <blockquote key={index}>{body}</blockquote>
      case 'bulletList':
      case 'taskList': return <ul key={index}>{body}</ul>
      case 'orderedList': return <ol key={index}>{body}</ol>
      case 'listItem': return <li key={index}>{body}</li>
      case 'taskItem':
        return (
          <li key={index} className="flex gap-1">
            {String(node.getAttribute('checked')) === 'true' ? '☑' : '☐'}
            {body}
          </li>
        )
      case 'codeBlock': return <pre key={index}><code>{body}</code></pre>
      case 'table': return <table key={index}><tbody>{body}</tbody></table>
      case 'tableRow': return <tr key={index}>{body}</tr>
      case 'tableHeader': return <th key={index}>{body}</th>
      case 'tableCell': return <td key={index}>{body}</td>
      case 'hardBreak': return <br key={index} />
      case 'horizontalRule': return <hr key={index} />
      case 'documentImage':
      case 'footnoteReference':
        return <span key={index}>{String(node.getAttribute('alt') ?? node.getAttribute('label') ?? '')}</span>
      default: return <Fragment key={index}>{body}</Fragment>
    }
  })
}

export function previewBody(state: Uint8Array) {
  const doc = documentFrom(state)

  try {
    return childrenOf(doc.getXmlFragment('default'))
  } finally {
    doc.destroy()
  }
}

export function DocumentPreview({
  item,
  share,
  className,
}: {
  item: Item
  share?: string
  className?: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    const element = ref.current

    if (share || !element || typeof IntersectionObserver === 'undefined') return

    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        setVisible(true)
        observer.disconnect()
      }
    })

    observer.observe(element)

    return () => observer.disconnect()
  }, [share])

  const { data } = useQuery({
    queryKey: ['document-preview', item.id, item.version],
    enabled: visible && !share,
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
    structuralSharing: false,
    queryFn: async () => {
      const result = await boardApi.getItem({ id: item.id })

      if (!result.state.length || result.item?.version !== item.version) return null

      return previewBody(result.state)
    },
  })

  return (
    <div ref={ref} className={'md-content ' + (className ?? '')}>
      {(!share && data) || <p>{item.content?.text}</p>}
    </div>
  )
}
