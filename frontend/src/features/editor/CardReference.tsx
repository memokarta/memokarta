import {
  Node,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from '@tiptap/react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router'
import { boardApi } from '@/lib/api'
import { useText } from '@/lib/locale'
import { kinds, type Kind, title } from '../board/model'

function Reference({ node }: NodeViewProps) {
  const t = useText()
  const id = node.attrs.itemId as string
  const { data, error, isPending } = useQuery({
    queryKey: ['reference', id],
    queryFn: async () => (await boardApi.getItem({ id })).item,
    staleTime: 0,
    gcTime: 0,
  })

  if (!data || error) {
    return (
      <NodeViewWrapper as="span" contentEditable={false}>
        {isPending ? '…' : t('Unavailable card', 'Карточка недоступна')}
      </NodeViewWrapper>
    )
  }

  const Icon = kinds[data.kind as Kind].icon
  const label = data.content?.title || data.content?.text || title(data, t)
  const destination = data.kind === 'board' ? '/b/' + id : '?item=' + id

  return (
    <NodeViewWrapper as="span" contentEditable={false}>
      <Link to={destination} className="card-reference">
        <Icon size={15} />
        <span className="truncate">{label}</span>
      </Link>
    </NodeViewWrapper>
  )
}

export const CardReference = Node.create({
  name: 'cardReference',
  group: 'inline',
  inline: true,
  atom: true,
  addAttributes: () => ({ itemId: { default: null } }),
  renderHTML: ({ node }) => ['span', { 'data-card': node.attrs.itemId }],
  addNodeView: () => ReactNodeViewRenderer(Reference),
})
