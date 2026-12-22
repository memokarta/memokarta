import {
  Node,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from '@tiptap/react'
import { useQuery } from '@tanstack/react-query'
import { LockKeyhole } from 'lucide-react'
import { Link } from 'react-router'
import { Shimmer } from '@/components/Shimmer'
import { boardApi } from '@/lib/api'
import { useText } from '@/lib/locale'
import { useItemHref } from '../board/itemLocation'
import { kinds, type Kind, title } from '../board/model'

function Reference({ node }: NodeViewProps) {
  const t = useText()
  const itemHref = useItemHref()
  const id = node.attrs.itemId as string
  const { data, isPending } = useQuery({
    queryKey: ['reference', id],
    queryFn: async () => (await boardApi.getItem({ id })).item,
    staleTime: 0,
    gcTime: 0,
  })

  if (!data) {
    return (
      <NodeViewWrapper as="span" contentEditable={false}>
        {isPending ? (
          <span className="inline-block w-24" aria-busy="true">
            <Shimmer className="h-4" />
          </span>
        ) : (
          <span
            className="card-reference"
            aria-label={t('Unavailable card', 'Карточка недоступна')}
            role="img"
          >
            <LockKeyhole size={15} />
          </span>
        )}
      </NodeViewWrapper>
    )
  }

  const Icon = kinds[data.kind as Kind].icon
  const label = data.content?.title || data.content?.text || title(data, t)
  const destination = data.kind === 'board' ? '/b/' + id : itemHref(id)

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
