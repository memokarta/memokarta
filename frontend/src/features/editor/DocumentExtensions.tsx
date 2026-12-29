import { useState } from 'react'
import {
  Mark,
  Node,
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type Editor,
  type NodeViewProps,
} from '@tiptap/react'
import { useQuery } from '@tanstack/react-query'
import { ChevronRight, LockKeyhole } from 'lucide-react'
import { MediaPlayer } from '@/components/AssetMedia'
import { playbackKind } from '@/lib/media'
import { AssetImage } from '@/components/AssetImage'
import { Shimmer } from '@/components/Shimmer'
import { boardApi, fileUrl } from '@/lib/api'
import { useText } from '@/lib/locale'

function cellAlignAttr() {
  return {
    align: {
      default: null,
      parseHTML: (element: HTMLElement) => element.style.textAlign || null,
      renderHTML: (attributes: Record<string, unknown>) =>
        typeof attributes.align === 'string' &&
        ['left', 'center', 'right'].includes(attributes.align)
          ? { style: `text-align:${attributes.align}` }
          : {},
    },
  }
}

function moveTableCell(editor: Editor, delta: 1 | -1) {
  const { state } = editor
  const { $from } = state.selection
  let tableDepth = -1

  for (let d = $from.depth; d > 0; d--) {
    if ($from.node(d).type.name === 'table') {
      tableDepth = d
      break
    }
  }

  if (tableDepth < 0) return false

  const tablePos = $from.start(tableDepth)
  const tableNode = $from.node(tableDepth)
  const cells: number[] = []

  tableNode.descendants((node, pos) => {
    if (node.type.name === 'tableHeader' || node.type.name === 'tableCell') {
      cells.push(tablePos + pos + 1)
      return false
    }
  })

  const current = cells.findIndex((pos, index) => {
    const next = cells[index + 1] ?? tablePos + tableNode.nodeSize

    return $from.pos >= pos && $from.pos < next
  })

  if (current < 0) return false

  const target = cells[current + delta]

  if (target === undefined) return false

  return editor.commands.setTextSelection(target + 1)
}

export const DocTable = Node.create({
  name: 'table',
  group: 'block',
  content: 'tableRow+',
  isolating: true,
  parseHTML: () => [{ tag: 'table' }],
  renderHTML: () => ['div', { class: 'doc-table-wrap' }, ['table', ['tbody', 0]]],
  addKeyboardShortcuts() {
    return {
      Tab: () => moveTableCell(this.editor, 1),
      'Shift-Tab': () => moveTableCell(this.editor, -1),
    }
  },
})

export const DocTableRow = Node.create({
  name: 'tableRow',
  content: '(tableHeader | tableCell)+',
  parseHTML: () => [{ tag: 'tr' }],
  renderHTML: () => ['tr', 0],
})

export const DocTableHeader = Node.create({
  name: 'tableHeader',
  content: 'block+',
  isolating: true,
  addAttributes: cellAlignAttr,
  parseHTML: () => [{ tag: 'th' }],
  renderHTML: ({ HTMLAttributes }) => ['th', HTMLAttributes, 0],
})

export const DocTableCell = Node.create({
  name: 'tableCell',
  content: 'block+',
  isolating: true,
  addAttributes: cellAlignAttr,
  parseHTML: () => [{ tag: 'td' }],
  renderHTML: ({ HTMLAttributes }) => ['td', HTMLAttributes, 0],
})

export function insertTable(editor: Editor, rows = 2, cols = 2) {
  const header = Array.from({ length: cols }, () => ({
    type: 'tableHeader',
    content: [{ type: 'paragraph' }],
  }))
  const body = Array.from({ length: Math.max(1, rows - 1) }, () => ({
    type: 'tableRow',
    content: Array.from({ length: cols }, () => ({
      type: 'tableCell',
      content: [{ type: 'paragraph' }],
    })),
  }))

  editor
    .chain()
    .focus()
    .insertContent({
      type: 'table',
      content: [{ type: 'tableRow', content: header }, ...body],
    })
    .run()
}

function TaskItemView({ node, editor, updateAttributes }: NodeViewProps) {
  const t = useText()
  const checked = Boolean(node.attrs.checked)

  return (
    <NodeViewWrapper
      as="li"
      className="doc-task-item"
      data-checked={String(checked)}
    >
      <label className="doc-task-box" contentEditable={false}>
        <input
          type="checkbox"
          checked={checked}
          disabled={!editor.isEditable}
          aria-label={t('Toggle task', 'Отметить задачу')}
          onChange={(event) =>
            updateAttributes({ checked: event.currentTarget.checked })
          }
        />
      </label>
      <NodeViewContent className="doc-task-content" />
    </NodeViewWrapper>
  )
}

export const TaskList = Node.create({
  name: 'taskList',
  group: 'block list',
  content: 'taskItem+',
  parseHTML: () => [{ tag: 'ul[data-type="taskList"]' }],
  renderHTML: () => [
    'ul',
    { class: 'doc-task-list', 'data-type': 'taskList' },
    0,
  ],
})

export const TaskItem = Node.create({
  name: 'taskItem',
  content: 'paragraph block*',
  defining: true,
  addAttributes: () => ({
    checked: {
      default: false,
      parseHTML: (element: HTMLElement) =>
        element.getAttribute('data-checked') === 'true',
      renderHTML: (attributes: Record<string, unknown>) => ({
        'data-checked': String(Boolean(attributes.checked)),
      }),
    },
  }),
  parseHTML: () => [{ tag: 'li[data-type="taskItem"]' }],
  renderHTML: ({ HTMLAttributes }) => [
    'li',
    { ...HTMLAttributes, 'data-type': 'taskItem' },
    0,
  ],
  addNodeView: () => ReactNodeViewRenderer(TaskItemView),
  addKeyboardShortcuts() {
    return {
      Enter: () => this.editor.commands.splitListItem('taskItem'),
      Backspace: () =>
        this.editor.isActive('taskItem') &&
        this.editor.state.selection.$from.parentOffset === 0
          ? this.editor.commands.liftListItem('taskItem')
          : false,
    }
  },
})

function DocumentImageView({ node }: NodeViewProps) {
  const t = useText()
  const assetId = (node.attrs.assetId as string | null) ?? ''
  const itemId = (node.attrs.itemId as string | null) ?? ''
  const alt = (node.attrs.alt as string | null) ?? ''
  const title = (node.attrs.title as string | null) ?? ''
  const query = useQuery({
    queryKey: ['reference', itemId],
    queryFn: async () => (await boardApi.getItem({ id: itemId })).item,
    enabled: !assetId && Boolean(itemId),
    staleTime: 0,
    gcTime: 0,
  })
  const resolvedAsset = assetId || query.data?.assetId || ''
  const kind = playbackKind(
    query.data?.assetType || String(node.attrs.assetType || ''),
    alt,
  )
  const caption = title || alt || query.data?.content?.title || ''

  if (!resolvedAsset) {
    return (
      <NodeViewWrapper as="span" className="doc-image" contentEditable={false}>
        {query.isPending ? (
          <Shimmer className="h-36 w-56 rounded-lg" />
        ) : (
          <span
            className="doc-image-missing"
            role="img"
            aria-label={t('Unavailable image', 'Изображение недоступно')}
          >
            <LockKeyhole size={16} />
            <span>{caption || t('Unavailable image', 'Изображение недоступно')}</span>
          </span>
        )}
      </NodeViewWrapper>
    )
  }

  return (
    <NodeViewWrapper as="span" className="doc-image" contentEditable={false}>
      {kind ? (
        <MediaPlayer
          key={resolvedAsset}
          kind={kind}
          src={fileUrl(resolvedAsset)}
          label={caption}
        />
      ) : (
        <AssetImage
          src={fileUrl(resolvedAsset)}
          alt={caption}
          title={title || undefined}
          loading="lazy"
        />
      )}
      {caption && <span className="doc-image-caption">{caption}</span>}
    </NodeViewWrapper>
  )
}

export const DocumentImage = Node.create({
  name: 'documentImage',
  group: 'inline',
  inline: true,
  atom: true,
  draggable: true,
  addAttributes: () => ({
    assetId: { default: null },
    assetType: { default: null },
    itemId: { default: null },
    alt: { default: '' },
    title: { default: '' },
  }),
  renderHTML: ({ node }) => [
    'span',
    {
      'data-image-asset': node.attrs.assetId || undefined,
      'data-image-item': node.attrs.itemId || undefined,
      'data-alt': node.attrs.alt || undefined,
    },
  ],
  addNodeView: () => ReactNodeViewRenderer(DocumentImageView),
})

function FootnoteRefView({ node }: NodeViewProps) {
  const identifier = (node.attrs.identifier as string | null) ?? ''
  const label = (node.attrs.label as string | null) || identifier

  return (
    <NodeViewWrapper
      as="sup"
      className="doc-footnote-ref"
      contentEditable={false}
    >
      <button
        type="button"
        onClick={(event) => {
          const root = event.currentTarget.closest('.prose-body')
          const target = root?.querySelector(
            `[data-footnote="${CSS.escape(identifier)}"]`,
          )

          target?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
        }}
      >
        [{label}]
      </button>
    </NodeViewWrapper>
  )
}

export const FootnoteReference = Node.create({
  name: 'footnoteReference',
  group: 'inline',
  inline: true,
  atom: true,
  addAttributes: () => ({
    identifier: { default: '' },
    label: { default: '' },
  }),
  renderHTML: ({ node }) => [
    'sup',
    { 'data-footnote-ref': node.attrs.identifier },
    `[${node.attrs.label || node.attrs.identifier}]`,
  ],
  addNodeView: () => ReactNodeViewRenderer(FootnoteRefView),
})

function FootnoteDefView({ node }: NodeViewProps) {
  const identifier = (node.attrs.identifier as string | null) ?? ''
  const label = (node.attrs.label as string | null) || identifier

  return (
    <NodeViewWrapper
      className="doc-footnote-def"
      data-footnote={identifier}
    >
      <span className="doc-footnote-label" contentEditable={false}>
        {label}.
      </span>
      <NodeViewContent className="doc-footnote-body" />
    </NodeViewWrapper>
  )
}

export const FootnoteDefinition = Node.create({
  name: 'footnoteDefinition',
  group: 'block',
  content: 'block+',
  defining: true,
  addAttributes: () => ({
    identifier: { default: '' },
    label: { default: '' },
  }),
  renderHTML: ({ node }) => [
    'div',
    {
      class: 'doc-footnote-def',
      'data-footnote': node.attrs.identifier,
    },
    0,
  ],
  addNodeView: () => ReactNodeViewRenderer(FootnoteDefView),
})

export const KbdMark = Mark.create({
  name: 'kbd',
  parseHTML: () => [{ tag: 'kbd' }],
  renderHTML: () => ['kbd', 0],
})

export const SubscriptMark = Mark.create({
  name: 'subscript',
  excludes: 'superscript',
  parseHTML: () => [{ tag: 'sub' }],
  renderHTML: () => ['sub', 0],
})

export const SuperscriptMark = Mark.create({
  name: 'superscript',
  excludes: 'subscript',
  parseHTML: () => [{ tag: 'sup:not([data-footnote-ref])' }],
  renderHTML: () => ['sup', 0],
})

export const HighlightMark = Mark.create({
  name: 'highlight',
  parseHTML: () => [{ tag: 'mark' }],
  renderHTML: () => ['mark', 0],
})

function DetailsView({ node }: NodeViewProps) {
  const t = useText()
  const [open, setOpen] = useState(() => Boolean(node.attrs.open))
  const summary =
    (node.attrs.summary as string | null) || t('Details', 'Подробнее')

  return (
    <NodeViewWrapper className="doc-details" data-open={String(open)}>
      <button
        type="button"
        className="doc-details-summary"
        contentEditable={false}
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <ChevronRight size={16} />
        <span>{summary}</span>
      </button>
      <div className="doc-details-body" hidden={!open}>
        <NodeViewContent />
      </div>
    </NodeViewWrapper>
  )
}

export const DetailsBlock = Node.create({
  name: 'details',
  group: 'block',
  content: 'block+',
  defining: true,
  addAttributes: () => ({
    summary: { default: '' },
    open: { default: false },
  }),
  parseHTML: () => [{ tag: 'details' }],
  renderHTML: ({ node }) => [
    'details',
    node.attrs.open ? { open: '' } : {},
    ['summary', node.attrs.summary || 'Details'],
    ['div', 0],
  ],
  addNodeView: () => ReactNodeViewRenderer(DetailsView),
})

export const DocumentMarkdownExtensions = [
  DocTable,
  DocTableRow,
  DocTableHeader,
  DocTableCell,
  TaskList,
  TaskItem,
  DocumentImage,
  FootnoteReference,
  FootnoteDefinition,
  KbdMark,
  SubscriptMark,
  SuperscriptMark,
  HighlightMark,
  DetailsBlock,
]
