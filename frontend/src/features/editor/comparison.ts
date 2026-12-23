import { diffArrays } from 'diff'

export type CodeRow = {
  before?: number
  after?: number
  beforeIndex?: number
  afterIndex?: number
  sign: '+' | '-' | ' '
  text: string
  sourceLine?: number
  rawLine?: string
}

export type ParsedDiff = {
  rows: CodeRow[]
  before: string
  after: string
  removed: number
  added: number
  beforeLabel: string
  afterLabel: string
}

function lines(text: string) {
  return text ? text.replaceAll('\r\n', '\n').split('\n') : []
}

export function compare(before: string, after: string) {
  const left = lines(before)
  const right = lines(after)
  const chunks = diffArrays(left, right, { maxEditLength: 3000, timeout: 100 })
  const changes = chunks ?? [
    { removed: true, added: false, value: left },
    { removed: false, added: true, value: right },
  ]
  const rows: CodeRow[] = []
  let a = 0
  let b = 0
  let removed = 0
  let added = 0

  for (const part of changes) {
    if (part.removed) removed += part.value.length
    if (part.added) added += part.value.length

    for (const text of part.value) {
      rows.push({
        before: part.added ? undefined : ++a,
        after: part.removed ? undefined : ++b,
        beforeIndex: part.added ? undefined : a - 1,
        afterIndex: part.removed ? undefined : b - 1,
        sign: part.removed ? '-' : part.added ? '+' : ' ',
        text,
      })
    }
  }

  return { rows, removed, added, replaced: !chunks }
}

const hunkPattern = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/

function cleanHeaderLabel(value: string) {
  return value
    .trim()
    .replace(/^[ab]\//, '')
    .replace(/\t.*$/, '')
}

export function parseUnifiedDiff(
  raw: string,
  contentStartLine?: number,
): ParsedDiff {
  const input = lines(raw)
  let index = 0
  let beforeLabel = ''
  let afterLabel = ''

  // Skip optional git diff preamble lines before the first hunk/change.
  while (
    index < input.length &&
    /^(?:diff --git |index [0-9a-f]+\.\.[0-9a-f]+|old mode |new mode |new file mode |deleted file mode )/.test(
      input[index],
    )
  ) {
    index++
  }

  if (
    index + 1 < input.length &&
    input[index].startsWith('--- ') &&
    input[index + 1].startsWith('+++ ')
  ) {
    beforeLabel = cleanHeaderLabel(input[index].slice(4))
    afterLabel = cleanHeaderLabel(input[index + 1].slice(4))
    index += 2
  }

  // Detect whether context lines use the standard unified diff leading-space prefix.
  let hasContext = false
  let allPrefixed = true

  for (let i = index; i < input.length; i++) {
    const line = input[i]

    if (
      !line ||
      line.startsWith('+') ||
      line.startsWith('-') ||
      hunkPattern.test(line) ||
      line === '\\ No newline at end of file'
    ) {
      continue
    }

    hasContext = true

    if (!line.startsWith(' ')) {
      allPrefixed = false
      break
    }
  }

  const stripContextSpace = hasContext && allPrefixed
  const rows: CodeRow[] = []
  const beforeLines: string[] = []
  const afterLines: string[] = []
  let a = 0
  let b = 0
  let removed = 0
  let added = 0

  for (let i = index; i < input.length; i++) {
    const line = input[i]

    if (line === '\\ No newline at end of file') continue

    const hunk = hunkPattern.exec(line)

    if (hunk) {
      a = Math.max(0, Number(hunk[1]) - 1)
      b = Math.max(0, Number(hunk[2]) - 1)
      continue
    }

    const sourceLine =
      contentStartLine !== undefined ? contentStartLine + i : undefined

    if (line.startsWith('-')) {
      const text = line.slice(1)
      const beforeIndex = beforeLines.length

      beforeLines.push(text)
      removed++
      rows.push({
        before: ++a,
        after: undefined,
        beforeIndex,
        afterIndex: undefined,
        sign: '-',
        text,
        sourceLine,
        rawLine: line,
      })
    } else if (line.startsWith('+')) {
      const text = line.slice(1)
      const afterIndex = afterLines.length

      afterLines.push(text)
      added++
      rows.push({
        before: undefined,
        after: ++b,
        beforeIndex: undefined,
        afterIndex,
        sign: '+',
        text,
        sourceLine,
        rawLine: line,
      })
    } else {
      const text =
        stripContextSpace && line.startsWith(' ') ? line.slice(1) : line
      const beforeIndex = beforeLines.length
      const afterIndex = afterLines.length

      beforeLines.push(text)
      afterLines.push(text)
      rows.push({
        before: ++a,
        after: ++b,
        beforeIndex,
        afterIndex,
        sign: ' ',
        text,
        sourceLine,
        rawLine: line,
      })
    }
  }

  return {
    rows,
    before: beforeLines.join('\n'),
    after: afterLines.join('\n'),
    removed,
    added,
    beforeLabel,
    afterLabel,
  }
}

export function copyChanges(rows: CodeRow[]) {
  return rows.map((row) => row.sign + row.text).join('\n')
}
