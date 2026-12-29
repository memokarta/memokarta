import { memo, useMemo, type ComponentPropsWithoutRef } from 'react'
import { Link } from 'react-router'
import Markdown, { defaultUrlTransform, type Components } from 'react-markdown'
import rehypeRaw from 'rehype-raw'
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize'
import remarkGfm from 'remark-gfm'
import { ContentLink } from '@/components/ContentLink'
import { AssetImage } from '@/components/AssetImage'
import { fileUrl } from '@/lib/api'
import { useItemHref } from '../board/itemLocation'
import { hasFencedBlocks } from './fences'

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const sanitizeSchema = {
  ...defaultSchema,
  clobberPrefix: '',
  tagNames: [
    ...(defaultSchema.tagNames ?? []),
    'kbd',
    'mark',
    'u',
    'details',
    'summary',
    'section',
  ],
  protocols: {
    ...defaultSchema.protocols,
    href: ['http', 'https', 'mailto', 'mind'],
    src: ['http', 'https', 'mind'],
  },
  attributes: {
    ...defaultSchema.attributes,
    details: ['open'],
    th: [...(defaultSchema.attributes?.th ?? []), 'align'],
    td: [...(defaultSchema.attributes?.td ?? []), 'align'],
    input: ['type', 'checked', 'disabled'],
    section: ['dataFootnotes', 'className'],
    a: [
      ...(defaultSchema.attributes?.a ?? []),
      'dataFootnoteRef',
      'dataFootnoteBackref',
      'ariaDescribedBy',
      'ariaLabel',
    ],
    h2: [...(defaultSchema.attributes?.h2 ?? []), 'id', 'className'],
    li: [...(defaultSchema.attributes?.li ?? []), 'id', 'className'],
    ul: [...(defaultSchema.attributes?.ul ?? []), 'className'],
    sup: [...(defaultSchema.attributes?.sup ?? []), 'id'],
  },
}

type MdastNode = {
  type: string
  value?: string
  children?: MdastNode[]
}

// Preserve single newlines inside card paragraphs and blockquotes as <br>,
// matching how card text renders line breaks without affecting tables or lists.
function remarkSoftBreaks() {
  const skipParents = new Set(['code', 'inlineCode', 'html', 'tableCell'])

  function visit(node: MdastNode) {
    if (!node.children || skipParents.has(node.type)) return

    const next: MdastNode[] = []

    for (const child of node.children) {
      if (child.type === 'text' && child.value?.includes('\n')) {
        const parts = child.value.split('\n')

        parts.forEach((part, index) => {
          if (part) next.push({ type: 'text', value: part })
          if (index < parts.length - 1) next.push({ type: 'break' })
        })
      } else {
        visit(child)
        next.push(child)
      }
    }

    node.children = next
  }

  return (tree: MdastNode) => visit(tree)
}

const remarkPlugins = [remarkGfm, remarkSoftBreaks]
const rehypePlugins: ComponentPropsWithoutRef<typeof Markdown>['rehypePlugins'] =
  [rehypeRaw, [rehypeSanitize, sanitizeSchema]]

function urlTransform(url: string) {
  if (/^mind:\/\/(item|asset)\//i.test(url)) return url

  return defaultUrlTransform(url)
}

function parseMindUrl(url: string | undefined, kind: 'item' | 'asset') {
  if (!url) return undefined

  const prefix = `mind://${kind}/`

  if (!url.toLowerCase().startsWith(prefix)) return undefined

  const id = url.slice(prefix.length).trim()

  return uuidPattern.test(id) ? id : undefined
}

const blockPatterns = [
  /^ {0,3}#{1,6}[ \t]+\S/m,
  /^ {0,3}[-*+][ \t]+\S/m,
  /^ {0,3}\d+\.[ \t]+\S/m,
  /^ {0,3}>[ \t]?\S/m,
  /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/m,
  /^ {0,3}\|?.+\|.+\n {0,3}\|?[ \t]*:?-{3,}:?[ \t]*\|/m,
  /^ {0,3}\[\^[^\]]+\]:/m,
  /<(kbd|mark|u|details)\b/i,
]

const inlinePatterns = [
  /`[^`\n]+`/,
  /\*\*[^*\s](?:[^*\n]*[^*\s])?\*\*/,
  /(?:^|[^\p{L}\p{N}_])__[^_\s](?:[^_\n]*[^_\s])?__(?=$|[^\p{L}\p{N}_])/u,
  /(?:^|[^*])\*[^*\s](?:[^*\n]*[^*\s])?\*(?!\*)/,
  /(?:^|[^\p{L}\p{N}_])_[^_\s](?:[^_\n]*[^_\s])?_(?=$|[^\p{L}\p{N}_])/u,
  /~~[^~\s](?:[^~\n]*[^~\s])?~~/,
  /!?\[[^\]\n]+\]\((?:https?:\/\/|mailto:|mind:\/\/)[^)\s]+/i,
  /\[\^[^\]\s]+\]/,
  /(?:^|[\s(])https?:\/\/[^\s<>)]+/i,
]

export function hasCardMarkdown(text?: string): boolean {
  if (!text) return false
  if (hasFencedBlocks(text)) return true

  const normalized = text.replaceAll('\r\n', '\n')

  return (
    blockPatterns.some((pattern) => pattern.test(normalized)) ||
    inlinePatterns.some((pattern) => pattern.test(normalized))
  )
}

export function hasMultiLineGfm(text: string): boolean {
  const normalized = text.replaceAll('\r\n', '\n')

  return (
    /^ {0,3}\|?.+\|.+\n {0,3}\|?[ \t]*:?-{3,}:?[ \t]*\|/m.test(normalized) ||
    /^ {0,3}\[\^[^\]]+\]:/m.test(normalized) ||
    /<details\b/i.test(normalized)
  )
}

function CardMarkdownLink({
  node: _node,
  href,
  children,
  share,
  ...rest
}: ComponentPropsWithoutRef<'a'> & { node?: unknown; share?: string }) {
  void _node
  const itemHref = useItemHref()
  const itemId = parseMindUrl(href, 'item')

  if (itemId) {
    if (share) {
      return <span className="card-reference">{children}</span>
    }

    return (
      <Link
        to={itemHref(itemId)}
        className="card-reference nodrag"
        onClick={(event) => event.stopPropagation()}
      >
        {children}
      </Link>
    )
  }

  if (href?.startsWith('#')) {
    return (
      <a
        {...rest}
        href={href}
        className="md-footnote-link nodrag"
        onClick={(event) => event.stopPropagation()}
      >
        {children}
      </a>
    )
  }

  if (!href) {
    return <span>{children}</span>
  }

  return (
    <ContentLink
      {...rest}
      href={href}
      className="md-link nodrag"
      onClick={(event) => event.stopPropagation()}
    >
      {children}
    </ContentLink>
  )
}

function CardMarkdownImage({
  src,
  alt,
  share,
}: ComponentPropsWithoutRef<'img'> & { share?: string }) {
  const assetId = parseMindUrl(src, 'asset')

  if (assetId) {
    return (
      <AssetImage
        src={fileUrl(assetId, share)}
        alt={alt ?? ''}
        className="md-image"
        loading="lazy"
        draggable={false}
      />
    )
  }

  if (!src || !/^https?:\/\//i.test(src)) return null

  return (
    <img
      src={src}
      alt={alt ?? ''}
      className="md-image"
      loading="lazy"
      draggable={false}
    />
  )
}

const htmlTagPattern = /<[a-z!/]/i

export const MarkdownView = memo(function MarkdownView({
  text,
  className,
  share,
}: {
  text: string
  className?: string
  share?: string
}) {
  const hasHtml = htmlTagPattern.test(text)
  const components = useMemo<Components>(
    () => ({
      a: (props) => <CardMarkdownLink {...props} share={share} />,
      img: (props) => <CardMarkdownImage {...props} share={share} />,
      code: ({ node: _node, className: codeClass, children, ...rest }) => {
        void _node
        return (
          <code
            {...rest}
            className={codeClass ? 'md-code ' + codeClass : 'md-code'}
          >
            {children}
          </code>
        )
      },
      table: ({ node: _node, children, ...rest }) => {
        void _node
        return (
          <div className="md-table-wrap">
            <table {...rest}>{children}</table>
          </div>
        )
      },
      details: ({ node: _node, children, ...rest }) => {
        void _node
        return (
          <details
            {...rest}
            className="md-details nodrag"
            onClick={(event) => event.stopPropagation()}
          >
            {children}
          </details>
        )
      },
      input: ({ node: _node, type, checked, ...rest }) => {
        void _node
        return type === 'checkbox' ? (
          <input
            {...rest}
            type="checkbox"
            checked={Boolean(checked)}
            readOnly
            disabled
            className="md-checkbox"
          />
        ) : null
      },
    }),
    [share],
  )

  if (!text.trim()) return null

  return (
    <div className={className ? 'md-content ' + className : 'md-content'}>
      <Markdown
        remarkPlugins={remarkPlugins}
        rehypePlugins={hasHtml ? rehypePlugins : undefined}
        urlTransform={urlTransform}
        components={components}
      >
        {text}
      </Markdown>
    </div>
  )
})
