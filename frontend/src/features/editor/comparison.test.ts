import { describe, expect, it } from 'vitest'
import { compare, copyChanges, parseUnifiedDiff } from './comparison'
import { hasFencedBlocks, parseDiffLanguage, parseFencedBlocks } from './fences'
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

describe('unified diff parsing', () => {
  it('parses standard unified diffs with headers, hunks and source lines', () => {
    const raw = [
      '--- a/config.yaml',
      '+++ b/config.yaml',
      '@@ -10,3 +10,3 @@',
      ' host: localhost',
      '-port: 3000',
      '+port: 8080',
      ' tls: true',
    ].join('\n')

    const parsed = parseUnifiedDiff(raw, 4)

    expect(parsed.beforeLabel).toBe('config.yaml')
    expect(parsed.afterLabel).toBe('config.yaml')
    expect(parsed.added).toBe(1)
    expect(parsed.removed).toBe(1)
    expect(parsed.before).toBe('host: localhost\nport: 3000\ntls: true')
    expect(parsed.after).toBe('host: localhost\nport: 8080\ntls: true')
    expect(parsed.rows[0]).toMatchObject({
      before: 10,
      after: 10,
      beforeIndex: 0,
      afterIndex: 0,
      sign: ' ',
      sourceLine: 7,
      rawLine: ' host: localhost',
    })
    expect(parsed.rows[1]).toMatchObject({
      before: 11,
      after: undefined,
      sign: '-',
      sourceLine: 8,
      rawLine: '-port: 3000',
    })
    expect(parsed.rows[2]).toMatchObject({
      before: undefined,
      after: 11,
      sign: '+',
      sourceLine: 9,
      rawLine: '+port: 8080',
    })
  })

  it('preserves indentation when context lines omit the leading space prefix', () => {
    const raw = [
      'function greet() {',
      '  const a = 1',
      '-  return a',
      '+  return a + 1',
      '}',
    ].join('\n')

    const parsed = parseUnifiedDiff(raw)

    expect(parsed.before).toBe('function greet() {\n  const a = 1\n  return a\n}')
    expect(parsed.after).toBe('function greet() {\n  const a = 1\n  return a + 1\n}')
  })
})

describe('fenced code and diff blocks', () => {
  it('detects diff language variants cleanly', () => {
    expect(parseDiffLanguage('diff')).toEqual({ isDiff: true, language: '' })
    expect(parseDiffLanguage('diff ts')).toEqual({ isDiff: true, language: 'ts' })
    expect(parseDiffLanguage('diff:yaml')).toEqual({ isDiff: true, language: 'yaml' })
    expect(parseDiffLanguage('DIFF text')).toEqual({ isDiff: true, language: '' })
    expect(parseDiffLanguage('typescript')).toEqual({ isDiff: false, language: 'typescript' })
    expect(parseDiffLanguage('plaintext')).toEqual({ isDiff: false, language: '' })
  })

  it('splits prose, code and diff blocks with exact 1-based line numbers', () => {
    const text = [
      'Before note',
      '',
      '```ts',
      'const a = 1',
      '```',
      '',
      '````diff md',
      '-```js',
      '+```ts',
      '````',
      'After note',
    ].join('\n')

    expect(hasFencedBlocks(text)).toBe(true)
    expect(hasFencedBlocks('Plain card text')).toBe(false)
    expect(hasFencedBlocks('Unclosed ```ts\nconst a = 1')).toBe(false)

    const blocks = parseFencedBlocks(text)

    expect(blocks).toHaveLength(5)
    expect(blocks[0]).toEqual({
      type: 'prose',
      startLine: 1,
      lines: [
        { line: 1, text: 'Before note' },
        { line: 2, text: '' },
      ],
    })
    expect(blocks[1]).toEqual({
      type: 'code',
      language: 'ts',
      code: 'const a = 1',
      startLine: 3,
      contentStartLine: 4,
      endLine: 5,
    })
    expect(blocks[3]).toEqual({
      type: 'diff',
      language: 'md',
      raw: '-```js\n+```ts',
      startLine: 7,
      contentStartLine: 8,
      endLine: 10,
    })
    expect(blocks[4]).toEqual({
      type: 'prose',
      startLine: 11,
      lines: [{ line: 11, text: 'After note' }],
    })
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
