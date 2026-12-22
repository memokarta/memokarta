import { diffArrays } from 'diff'

export type CodeRow = {
  before?: number
  after?: number
  sign: '+' | '-' | ' '
  text: string
}

function lines(text: string) {
  return text ? text.replaceAll('\r\n', '\n').split('\n') : []
}

export function compare(before: string, after: string) {
  const left = lines(before)
  const right = lines(after)
  const chunks = diffArrays(
    left,
    right,
    { maxEditLength: 3000, timeout: 100 },
  )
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
        sign: part.removed ? '-' : part.added ? '+' : ' ',
        text,
      })
    }
  }

  return { rows, removed, added, replaced: !chunks }
}

export function copyChanges(rows: CodeRow[]) {
  return rows
    .map((row) => row.sign + row.text)
    .join('\n')
}
