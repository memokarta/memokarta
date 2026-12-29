import { create } from '@bufbuild/protobuf'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { ItemSchema } from '@/gen/mind/v1/board_pb'
import { displayOf } from './blocks'
import { previewBody } from './DocumentPreview'

describe('document cards', () => {
  it('keeps marks and list structure without interpreting user HTML', () => {
    const doc = new Y.Doc()
    const heading = new Y.XmlElement('heading')
    const list = new Y.XmlElement('bulletList')
    const entry = new Y.XmlElement('listItem')
    const title = new Y.XmlText()
    const text = new Y.XmlText()

    doc.getXmlFragment('default').push([heading, list])
    heading.push([title])
    title.insert(0, 'Scope')
    list.push([entry])
    entry.push([text])
    text.insert(
      0,
      '<script>',
      { bold: {}, code: {} },
    )

    const html = renderToStaticMarkup(previewBody(Y.encodeStateAsUpdate(doc)))
    doc.destroy()

    expect(html).toContain('<h3>Scope</h3>')
    expect(html).toContain('<ul><li><strong><code')
    expect(html).toContain('&lt;script&gt;')
  })

  it('shows typed fields and respects an explicit summary', () => {
    const item = create(ItemSchema, {
      kind: 'document',
      content: { fields: [{ kind: 'badge', name: 'Risk', value: 'Low' }] },
    })

    expect(displayOf(item)).toBe('composed')
    item.content!.properties.display = 'summary'
    expect(displayOf(item)).toBe('summary')
  })
})
