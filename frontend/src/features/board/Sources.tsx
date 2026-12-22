import { ArrowUpRight, Link2 } from 'lucide-react'
import type { Item } from '@/gen/mind/v1/board_pb'
import { sources } from './blocks'

export function Source({ href, label }: { href: string; label: string }) {
  const figma = /(^|\.)figma\.com$/i.test(new URL(href).hostname)

  return (
    <a
      href={href}
      className="block-source nodrag"
      title={href}
      target="_blank"
      rel="noreferrer"
      onClick={(event) => event.stopPropagation()}
    >
      {figma ? (
        <svg width="14" height="16" viewBox="0 0 20 30" aria-hidden>
          <g fill="none" stroke="currentColor" strokeWidth="1.8">
            <rect x="1" y="1" width="18" height="9.3" rx="4.65" />
            <circle cx="14.5" cy="15" r="4.5" />
            <path d="M10 1v23.5A4.5 4.5 0 1 1 5.5 20H10M10 10.3H5.5a4.85 4.85 0 0 0 0 9.7" />
          </g>
        </svg>
      ) : (
        <Link2 size={13} aria-hidden />
      )}
      <span className="truncate">{label}</span>
      <ArrowUpRight size={13} />
    </a>
  )
}

export function SourceLinks({ item }: { item: Item }) {
  const links = sources(item.content!)

  if (!links.length) return null

  return (
    <div className="block-sources">
      {links.map(({ label, href }) => (
        <Source key={label + href} label={label} href={href} />
      ))}
    </div>
  )
}
