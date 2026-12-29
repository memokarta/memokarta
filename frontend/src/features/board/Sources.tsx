import {
  ArrowUpRight,
  CodeXml,
  FileText,
  Globe,
  Link2,
  PenTool,
} from 'lucide-react'
import { ContentLink } from '@/components/ContentLink'
import type { CardField, Content } from '@/gen/mind/v1/board_pb'
import { primarySource, sourceUrl } from './blocks'

export const sourceIcons = {
  link: Link2,
  file: FileText,
  code: CodeXml,
  globe: Globe,
  pen: PenTool,
}

export type SourceVariant = 'chip' | 'plain'

type SourceProps = {
  href: string
  label: string
  icon?: string
  variant?: SourceVariant
}

export function Source({
  href,
  label,
  icon = 'link',
  variant = 'chip',
}: SourceProps) {
  const Icon = Object.hasOwn(sourceIcons, icon)
    ? sourceIcons[icon as keyof typeof sourceIcons]
    : Link2
  const showIcon =
    icon !== 'none' && (variant === 'plain' || (icon !== 'link' && icon !== ''))

  return (
    <ContentLink
      href={href}
      className="block-source nodrag"
      data-variant={variant}
      title={href}
      onClick={(event) => event.stopPropagation()}
    >
      {showIcon && <Icon size={variant === 'chip' ? 12 : 13} aria-hidden />}
      <span className="truncate">{label}</span>
      <ArrowUpRight size={variant === 'chip' ? 12 : 13} aria-hidden />
    </ContentLink>
  )
}

export function SourceLinks({
  content,
  links,
}: {
  content: Content
  links: CardField[]
}) {
  const primary = primarySource(content)

  if (!primary && !links.length) return null

  return (
    <div className="block-sources">
      {primary && <Source {...primary} />}
      {links.map((field) => {
        const href = sourceUrl(field.value)

        return (
          href && <Source key={field.name} label={field.name} href={href} />
        )
      })}
    </div>
  )
}
