import { describe, expect, it } from 'vitest'
import { compare, copyChanges } from './comparison'
import { loadSyntax } from './syntax'

describe('text comparison', () => {
  it('keeps stable line numbers across insertions and different line endings', () => {
    const { rows, added, removed } = compare(
      'title: test\nbody: |\n  first\n  last',
      'title: test\r\nbody: |\r\n  first\r\n  second\r\n  last',
    )

    expect(added).toBe(1)
    expect(removed).toBe(0)
    expect(rows[3]).toMatchObject({ sign: '+', after: 4 })
    expect(rows[4]).toMatchObject({ before: 4, after: 5 })
    expect(copyChanges(rows)).toContain('+  second')
  })

  it('shows new, unchanged and removed text without an extra empty line', () => {
    const text = '{"a": 1}'
    const result = compare('', text)

    expect(copyChanges(result.rows)).toBe('+' + text)
    expect(compare(text, text)).toMatchObject({ added: 0, removed: 0 })
    expect(compare(text, '')).toMatchObject({ added: 0, removed: 1 })
  })

  it('keeps both sides when the edit budget is exceeded', () => {
    const result = compare('hello', 'a\n'.repeat(3200))

    expect(result.replaced).toBe(true)
    expect(result.rows.at(-1)?.after).toBe(3201)
  })
})

describe('syntax highlighting', () => {
  it.each([
    ['tsp', 'typespec', '@doc("test")\nmodel Tree { name?: string; }'],
    ['TS', 'typescript', 'const value: number = 1'],
    ['yml', 'yaml', 'name: test\nlist: []'],
    ['py', 'python', 'def hello():\n    return True'],
    ['rs', 'rust', 'let value = 2;'],
  ])('supports the %s alias and preserves exact source', async (alias, name, text) => {
    const highlight = await loadSyntax(alias)
    const fullName = await loadSyntax(name)
    const lines = highlight?.(text)

    expect(lines?.flat().some((token) => token.color?.includes('--shiki-token-'))).toBe(true)
    expect(lines).toEqual(fullName?.(text))
    expect(lines?.map((row) => row.map((token) => token.content).join('')).join('\n')).toBe(text)
  })

  it('leaves unrecognized or unsafe grammar names as plain text', async () => {
    expect(await loadSyntax('../ts')).toBeNull()
    expect(await loadSyntax('not-a-language')).toBeNull()
    expect(await loadSyntax('constructor')).toBeNull()
    expect(copyChanges(compare('<img src="bad">', 'new').rows)).toBe('-<img src="bad">\n+new')
  })
})
