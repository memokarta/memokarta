import { Fragment, type ReactNode } from 'react'
import { hasFencedBlocks } from './fences'

export type InlineNode =
  | { type: 'text'; value: string }
  | { type: 'code'; value: string }
  | { type: 'strong'; children: InlineNode[] }
  | { type: 'em'; children: InlineNode[] }
  | { type: 'strike'; children: InlineNode[] }
  | { type: 'link'; label: InlineNode[]; href: string }

export type MarkdownBlock =
  | { type: 'heading'; level: 1 | 2 | 3 | 4; text: string }
  | { type: 'hr' }
  | { type: 'blockquote'; lines: string[] }
  | { type: 'ul'; items: { text: string; checked?: boolean }[] }
  | { type: 'ol'; start: number; items: string[] }
  | { type: 'paragraph'; lines: string[] }

export type MarkdownLine =
  | { type: 'blank' }
  | { type: 'heading'; level: 1 | 2 | 3 | 4; text: string }
  | { type: 'hr' }
  | { type: 'blockquote'; text: string }
  | { type: 'ul'; text: string; checked?: boolean }
  | { type: 'ol'; marker: string; text: string }
  | { type: 'text'; text: string }

const headingPattern = /^ {0,3}(#{1,4})[ \t]+(.+?)(?:[ \t]+#*)?$/
const hrPattern = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/
const quotePattern = /^ {0,3}> ?(.*)$/
const ulPattern = /^ {0,3}[-*+][ \t]+(.*)$/
const olPattern = /^ {0,3}(\d+)\.[ \t]+(.*)$/
const taskPattern = /^\[([ xX])\][ \t]+(.*)$/
const wordCharPattern = /[\p{L}\p{N}_]/u
const escapableChars = new Set('\\`*_{}[]()#+-.!~|')

function isWordChar(ch?: string) {
  return ch !== undefined && wordCharPattern.test(ch)
}

function isWhitespace(ch?: string) {
  return ch === undefined || /\s/.test(ch)
}

function safeHref(raw: string): string | undefined {
  const trimmed = raw.trim()

  if (!trimmed) return undefined

  const stripped =
    trimmed.startsWith('<') && trimmed.endsWith('>')
      ? trimmed.slice(1, -1).trim()
      : trimmed

  try {
    const url = new URL(stripped)

    if (
      url.protocol === 'https:' ||
      url.protocol === 'http:' ||
      url.protocol === 'mailto:'
    ) {
      return url.href
    }
  } catch {
    return undefined
  }

  return undefined
}

function parseLink(
  input: string,
  start: number,
  allowLinks: boolean,
): { node: InlineNode; end: number } | null {
  if (!allowLinks || input[start] !== '[') return null

  let depth = 1
  let i = start + 1

  while (i < input.length && depth > 0) {
    const ch = input[i]

    if (ch === '\\' && i + 1 < input.length) {
      i += 2
      continue
    }

    if (ch === '`') {
      let ticks = 1
      while (input[i + ticks] === '`') ticks++
      const close = findCodeSpanClose(input, i + ticks, ticks)
      i = close !== -1 ? close + ticks : i + ticks
      continue
    }

    if (ch === '[') depth++
    else if (ch === ']') depth--

    if (depth > 0) i++
  }

  if (depth !== 0 || input[i + 1] !== '(') return null

  const labelRaw = input.slice(start + 1, i)
  let j = i + 2
  let parenDepth = 0

  while (j < input.length) {
    const ch = input[j]

    if (ch === '\\' && j + 1 < input.length) {
      j += 2
      continue
    }

    if (ch === '(') {
      parenDepth++
    } else if (ch === ')') {
      if (parenDepth === 0) break
      parenDepth--
    }

    j++
  }

  if (j >= input.length || input[j] !== ')') return null

  const destRaw = input.slice(i + 2, j).trim()
  // Strip optional link title like `https://example.com "Title"`.
  const destToken = destRaw.startsWith('<')
    ? destRaw.slice(0, destRaw.indexOf('>') + 1)
    : destRaw.split(/\s+/)[0] ?? ''
  const href = safeHref(destToken)

  if (!href) return null

  return {
    node: {
      type: 'link',
      label: parseInlineMarkdown(labelRaw, false),
      href,
    },
    end: j + 1,
  }
}

function findCodeSpanClose(
  input: string,
  from: number,
  ticks: number,
): number {
  let i = from

  while (i < input.length) {
    if (input[i] === '`') {
      let run = 1
      while (input[i + run] === '`') run++
      if (run === ticks) return i
      i += run
    } else {
      i++
    }
  }

  return -1
}

function findDelimClose(
  input: string,
  from: number,
  delim: string,
  requireBoundary: boolean,
): number {
  let i = from

  while (i <= input.length - delim.length) {
    const ch = input[i]

    if (ch === '\\' && i + 1 < input.length) {
      i += 2
      continue
    }

    if (ch === '`') {
      let ticks = 1
      while (input[i + ticks] === '`') ticks++
      const close = findCodeSpanClose(input, i + ticks, ticks)
      i = close !== -1 ? close + ticks : i + ticks
      continue
    }

    if (input.startsWith(delim, i)) {
      const prev = input[i - 1]
      const next = input[i + delim.length]
      const extraSame =
        delim.length === 1 &&
        (prev === delim || next === delim)

      if (
        !extraSame &&
        i > from &&
        !isWhitespace(prev) &&
        (!requireBoundary || !isWordChar(next))
      ) {
        return i
      }
    }

    i++
  }

  return -1
}

function pushText(nodes: InlineNode[], value: string) {
  if (!value) return

  const last = nodes.at(-1)

  if (last?.type === 'text') {
    last.value += value
  } else {
    nodes.push({ type: 'text', value })
  }
}

export function parseInlineMarkdown(
  input: string,
  allowLinks = true,
): InlineNode[] {
  if (!input) return []

  const nodes: InlineNode[] = []
  let i = 0

  while (i < input.length) {
    const ch = input[i]

    // Backslash escape
    if (ch === '\\' && i + 1 < input.length && escapableChars.has(input[i + 1])) {
      pushText(nodes, input[i + 1])
      i += 2
      continue
    }

    // Inline code span
    if (ch === '`') {
      let ticks = 1
      while (input[i + ticks] === '`') ticks++
      const close = findCodeSpanClose(input, i + ticks, ticks)

      if (close !== -1) {
        let code = input.slice(i + ticks, close)
        if (
          code.length >= 2 &&
          code.startsWith(' ') &&
          code.endsWith(' ') &&
          /[^ ]/.test(code)
        ) {
          code = code.slice(1, -1)
        }
        nodes.push({ type: 'code', value: code })
        i = close + ticks
        continue
      }

      pushText(nodes, input.slice(i, i + ticks))
      i += ticks
      continue
    }

    // Link [label](url)
    if (ch === '[') {
      const link = parseLink(input, i, allowLinks)

      if (link) {
        nodes.push(link.node)
        i = link.end
        continue
      }
    }

    // Strikethrough ~~text~~
    if (ch === '~' && input[i + 1] === '~' && !isWhitespace(input[i + 2])) {
      const close = findDelimClose(input, i + 2, '~~', false)

      if (close !== -1) {
        nodes.push({
          type: 'strike',
          children: parseInlineMarkdown(input.slice(i + 2, close), allowLinks),
        })
        i = close + 2
        continue
      }
    }

    // Bold + Italic ***text*** or ___text___
    if (
      (ch === '*' || ch === '_') &&
      input[i + 1] === ch &&
      input[i + 2] === ch &&
      !isWhitespace(input[i + 3]) &&
      (ch === '*' || !isWordChar(input[i - 1]))
    ) {
      const delim = ch + ch + ch
      const close = findDelimClose(input, i + 3, delim, ch === '_')

      if (close !== -1) {
        nodes.push({
          type: 'strong',
          children: [
            {
              type: 'em',
              children: parseInlineMarkdown(
                input.slice(i + 3, close),
                allowLinks,
              ),
            },
          ],
        })
        i = close + 3
        continue
      }
    }

    // Bold **text** or __text__
    if (
      (ch === '*' || ch === '_') &&
      input[i + 1] === ch &&
      !isWhitespace(input[i + 2]) &&
      (ch === '*' || !isWordChar(input[i - 1]))
    ) {
      const delim = ch + ch
      const close = findDelimClose(input, i + 2, delim, ch === '_')

      if (close !== -1) {
        nodes.push({
          type: 'strong',
          children: parseInlineMarkdown(input.slice(i + 2, close), allowLinks),
        })
        i = close + 2
        continue
      }
    }

    // Italic *text* or _text_
    if (
      (ch === '*' || ch === '_') &&
      input[i + 1] !== ch &&
      !isWhitespace(input[i + 1]) &&
      (ch === '*' || !isWordChar(input[i - 1]))
    ) {
      const close = findDelimClose(input, i + 1, ch, ch === '_')

      if (close !== -1) {
        nodes.push({
          type: 'em',
          children: parseInlineMarkdown(input.slice(i + 1, close), allowLinks),
        })
        i = close + 1
        continue
      }
    }

    pushText(nodes, ch)
    i++
  }

  return nodes
}

export function parseMarkdownLine(line: string): MarkdownLine {
  if (!line.trim()) return { type: 'blank' }

  const hr = hrPattern.exec(line)
  if (hr) return { type: 'hr' }

  const heading = headingPattern.exec(line)
  if (heading) {
    return {
      type: 'heading',
      level: heading[1].length as 1 | 2 | 3 | 4,
      text: heading[2].trim(),
    }
  }

  const quote = quotePattern.exec(line)
  if (quote) return { type: 'blockquote', text: quote[1] }

  const ul = ulPattern.exec(line)
  if (ul) {
    const task = taskPattern.exec(ul[1])

    if (task) {
      return {
        type: 'ul',
        text: task[2],
        checked: task[1].toLowerCase() === 'x',
      }
    }

    return { type: 'ul', text: ul[1] }
  }

  const ol = olPattern.exec(line)
  if (ol) return { type: 'ol', marker: ol[1], text: ol[2] }

  return { type: 'text', text: line }
}

export function parseMarkdownBlocks(text: string): MarkdownBlock[] {
  if (!text) return []

  const rawLines = text.replaceAll('\r\n', '\n').split('\n')
  const blocks: MarkdownBlock[] = []
  let i = 0

  while (i < rawLines.length) {
    const parsed = parseMarkdownLine(rawLines[i])

    if (parsed.type === 'blank') {
      i++
      continue
    }

    if (parsed.type === 'hr') {
      blocks.push({ type: 'hr' })
      i++
      continue
    }

    if (parsed.type === 'heading') {
      blocks.push({ type: 'heading', level: parsed.level, text: parsed.text })
      i++
      continue
    }

    if (parsed.type === 'blockquote') {
      const lines = [parsed.text]
      i++
      while (i < rawLines.length) {
        const next = parseMarkdownLine(rawLines[i])
        if (next.type !== 'blockquote') break
        lines.push(next.text)
        i++
      }
      blocks.push({ type: 'blockquote', lines })
      continue
    }

    if (parsed.type === 'ul') {
      const items: { text: string; checked?: boolean }[] = [
        { text: parsed.text, checked: parsed.checked },
      ]
      i++
      while (i < rawLines.length) {
        const next = parseMarkdownLine(rawLines[i])
        if (next.type !== 'ul') break
        items.push({ text: next.text, checked: next.checked })
        i++
      }
      blocks.push({ type: 'ul', items })
      continue
    }

    if (parsed.type === 'ol') {
      const start = Number.parseInt(parsed.marker, 10) || 1
      const items = [parsed.text]
      i++
      while (i < rawLines.length) {
        const next = parseMarkdownLine(rawLines[i])
        if (next.type !== 'ol') break
        items.push(next.text)
        i++
      }
      blocks.push({ type: 'ol', start, items })
      continue
    }

    const lines = [parsed.text]
    i++
    while (i < rawLines.length) {
      const next = parseMarkdownLine(rawLines[i])
      if (next.type !== 'text') break
      lines.push(next.text)
      i++
    }
    blocks.push({ type: 'paragraph', lines })
  }

  return blocks
}

export function hasCardMarkdown(text?: string): boolean {
  if (!text) return false
  if (hasFencedBlocks(text)) return true

  for (const line of text.replaceAll('\r\n', '\n').split('\n')) {
    const parsed = parseMarkdownLine(line)

    if (parsed.type !== 'blank' && parsed.type !== 'text') return true
    if (parsed.type === 'text') {
      const inline = parseInlineMarkdown(parsed.text)
      if (inline.some((node) => node.type !== 'text')) return true
    }
  }

  return false
}

function renderInlineNodes(nodes: InlineNode[]): ReactNode {
  return nodes.map((node, index) => {
    switch (node.type) {
      case 'text':
        return <Fragment key={index}>{node.value}</Fragment>
      case 'code':
        return (
          <code className="md-code" key={index}>
            {node.value}
          </code>
        )
      case 'strong':
        return <strong key={index}>{renderInlineNodes(node.children)}</strong>
      case 'em':
        return <em key={index}>{renderInlineNodes(node.children)}</em>
      case 'strike':
        return <del key={index}>{renderInlineNodes(node.children)}</del>
      case 'link':
        return (
          <a
            key={index}
            href={node.href}
            className="md-link nodrag"
            target="_blank"
            rel="noopener noreferrer"
            onClick={(event) => event.stopPropagation()}
          >
            {renderInlineNodes(node.label)}
          </a>
        )
    }
  })
}

export function InlineMarkdown({ text }: { text: string }) {
  return <>{renderInlineNodes(parseInlineMarkdown(text))}</>
}

export function MarkdownBlocks({
  text,
  className,
}: {
  text: string
  className?: string
}) {
  const blocks = parseMarkdownBlocks(text)

  if (!blocks.length) return null

  const rootClass = className ? 'md-content ' + className : 'md-content'

  if (blocks.length === 1 && blocks[0].type === 'paragraph') {
    return (
      <p className={rootClass}>
        {blocks[0].lines.map((line, lineIndex) => (
          <Fragment key={lineIndex}>
            {lineIndex > 0 && <br />}
            <InlineMarkdown text={line} />
          </Fragment>
        ))}
      </p>
    )
  }

  return (
    <div className={rootClass}>
      {blocks.map((block, index) => {
        switch (block.type) {
          case 'heading':
            return (
              <div
                key={index}
                className="md-heading"
                data-level={block.level}
              >
                <InlineMarkdown text={block.text} />
              </div>
            )
          case 'hr':
            return <hr key={index} className="md-hr" />
          case 'blockquote':
            return (
              <blockquote key={index} className="md-quote">
                {block.lines.map((line, lineIndex) => (
                  <Fragment key={lineIndex}>
                    {lineIndex > 0 && <br />}
                    <InlineMarkdown text={line} />
                  </Fragment>
                ))}
              </blockquote>
            )
          case 'ul':
            return (
              <ul key={index} className="md-list">
                {block.items.map((item, itemIndex) => (
                  <li
                    key={itemIndex}
                    data-task={item.checked !== undefined ? String(item.checked) : undefined}
                  >
                    {item.checked !== undefined && (
                      <span className="md-task-box" aria-hidden="true">
                        {item.checked ? '☑' : '☐'}
                      </span>
                    )}
                    <span>
                      <InlineMarkdown text={item.text} />
                    </span>
                  </li>
                ))}
              </ul>
            )
          case 'ol':
            return (
              <ol key={index} start={block.start} className="md-list md-ordered">
                {block.items.map((item, itemIndex) => (
                  <li key={itemIndex}>
                    <InlineMarkdown text={item} />
                  </li>
                ))}
              </ol>
            )
          case 'paragraph':
            return (
              <p key={index}>
                {block.lines.map((line, lineIndex) => (
                  <Fragment key={lineIndex}>
                    {lineIndex > 0 && <br />}
                    <InlineMarkdown text={line} />
                  </Fragment>
                ))}
              </p>
            )
        }
      })}
    </div>
  )
}
