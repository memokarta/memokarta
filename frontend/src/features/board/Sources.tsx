import {
  ArrowUpRight,
  CodeXml,
  FileText,
  Globe,
  Link2,
  PenTool,
} from 'lucide-react'
import type { CardField, Content } from '@/gen/mind/v1/board_pb'
import { primarySource, sourceUrl } from './blocks'

export const sourceIcons = {
  link: Link2,
  file: FileText,
  code: CodeXml,
  globe: Globe,
  pen: PenTool,
}

type SourceProps = { href: string; label: string; icon?: string }

export function Source({ href, label, icon = 'link' }: SourceProps) {
  const Icon = Object.hasOwn(sourceIcons, icon)
    ? sourceIcons[icon as keyof typeof sourceIcons]
    : Link2

  return (
    <a
      href={href}
      className="block-source nodrag"
      title={href}
      target="_blank"
      rel="noreferrer"
      onClick={(event) => event.stopPropagation()}
    >
      {icon !== 'none' && <Icon size={13} aria-hidden />}
      <span className="truncate">{label}</span>
      <ArrowUpRight size={13} />
    </a>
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
