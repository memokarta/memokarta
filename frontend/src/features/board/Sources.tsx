import {
  ArrowUpRight,
  CodeXml,
  FileText,
  Globe,
  Link2,
  PenTool,
} from 'lucide-react'
import type { Content } from '@/gen/mind/v1/board_pb'
import { sources } from './blocks'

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

export function SourceLinks({ content }: { content: Content }) {
  const links = sources(content)

  if (!links.length) return null

  return (
    <div className="block-sources">
      {links.map((link) => (
        <Source key={link.label + link.href} {...link} />
      ))}
    </div>
  )
}
