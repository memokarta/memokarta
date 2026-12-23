export type ProseLine = {
  line: number
  text: string
}

export type TextBlock =
  | {
      type: 'prose'
      startLine: number
      lines: ProseLine[]
    }
  | {
      type: 'code'
      language: string
      code: string
      startLine: number
      contentStartLine: number
      endLine: number
    }
  | {
      type: 'diff'
      language: string
      raw: string
      startLine: number
      contentStartLine: number
      endLine: number
    }

const openFencePattern = /^ {0,3}(`{3,}|~{3,})(.*)$/

export function parseDiffLanguage(info: string): {
  isDiff: boolean
  language: string
} {
  const trimmed = info.trim()

  if (!trimmed) return { isDiff: false, language: '' }
  if (/^diff$/i.test(trimmed)) return { isDiff: true, language: '' }

  const match = /^diff(?::|\s+)(\S+)/i.exec(trimmed)

  if (match) {
    const inner = match[1].trim()

    return {
      isDiff: true,
      language:
        inner.toLowerCase() === 'text' || inner.toLowerCase() === 'plaintext'
          ? ''
          : inner,
    }
  }

  const first = trimmed.split(/\s+/)[0] ?? ''

  return {
    isDiff: false,
    language:
      first.toLowerCase() === 'text' || first.toLowerCase() === 'plaintext'
        ? ''
        : first,
  }
}

function isClosingFence(line: string, marker: string) {
  const trimmed = line.replace(/^ {0,3}/, '')

  if (!trimmed.startsWith(marker)) return false

  const char = marker[0]
  let i = marker.length

  while (i < trimmed.length && trimmed[i] === char) i++
  while (i < trimmed.length && (trimmed[i] === ' ' || trimmed[i] === '\t')) i++

  return i === trimmed.length
}

export function parseFencedBlocks(text: string): TextBlock[] {
  if (!text) return []

  const rawLines = text.replaceAll('\r\n', '\n').split('\n')
  const blocks: TextBlock[] = []
  let prose: ProseLine[] = []

  function flushProse() {
    if (!prose.length) return

    blocks.push({
      type: 'prose',
      startLine: prose[0].line,
      lines: prose,
    })
    prose = []
  }

  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i]
    const match = openFencePattern.exec(line)

    if (match) {
      const marker = match[1]
      const info = match[2]

      // CommonMark forbids backticks in backtick fence info strings.
      if (marker[0] !== '`' || !info.includes('`')) {
        let close = -1

        for (let j = i + 1; j < rawLines.length; j++) {
          if (isClosingFence(rawLines[j], marker)) {
            close = j
            break
          }
        }

        if (close !== -1) {
          flushProse()

          const body = rawLines.slice(i + 1, close).join('\n')
          const { isDiff, language } = parseDiffLanguage(info)

          if (isDiff) {
            blocks.push({
              type: 'diff',
              language,
              raw: body,
              startLine: i + 1,
              contentStartLine: i + 2,
              endLine: close + 1,
            })
          } else {
            blocks.push({
              type: 'code',
              language,
              code: body,
              startLine: i + 1,
              contentStartLine: i + 2,
              endLine: close + 1,
            })
          }

          i = close
          continue
        }
      }
    }

    prose.push({ line: i + 1, text: line })
  }

  flushProse()

  return blocks
}

export function hasFencedBlocks(text?: string): boolean {
  if (!text || (!text.includes('```') && !text.includes('~~~'))) return false

  return parseFencedBlocks(text).some((block) => block.type !== 'prose')
}
