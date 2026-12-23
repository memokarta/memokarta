import { describe, expect, it } from 'vitest'
import {
  hasCardMarkdown,
  parseInlineMarkdown,
  parseMarkdownBlocks,
  parseMarkdownLine,
} from './markdown'

describe('inline markdown parser', () => {
  it('parses bold, inline code, and links from card text', () => {
    expect(
      parseInlineMarkdown(
        '**Источник:** таблица `viewed_courses` ([PRD-110](https://artintrovert.youtrack.cloud/issue/PRD-110))',
      ),
    ).toEqual([
      { type: 'strong', children: [{ type: 'text', value: 'Источник:' }] },
      { type: 'text', value: ' таблица ' },
      { type: 'code', value: 'viewed_courses' },
      { type: 'text', value: ' (' },
      {
        type: 'link',
        label: [{ type: 'text', value: 'PRD-110' }],
        href: 'https://artintrovert.youtrack.cloud/issue/PRD-110',
      },
      { type: 'text', value: ')' },
    ])
  })

  it('supports inline code nested inside bold text', () => {
    expect(parseInlineMarkdown('До **5 параллельных `GET`** на открытие')).toEqual([
      { type: 'text', value: 'До ' },
      {
        type: 'strong',
        children: [
          { type: 'text', value: '5 параллельных ' },
          { type: 'code', value: 'GET' },
        ],
      },
      { type: 'text', value: ' на открытие' },
    ])
  })

  it('does not italicize snake_case identifiers or spaced asterisks', () => {
    expect(
      parseInlineMarkdown('viewed_courses, dense_vector, post_filter and 2 * 3 * 4'),
    ).toEqual([
      {
        type: 'text',
        value: 'viewed_courses, dense_vector, post_filter and 2 * 3 * 4',
      },
    ])
  })

  it('parses italic, bold-italic, strikethrough, and escaped characters', () => {
    expect(
      parseInlineMarkdown('*italic* _also_ ***both*** ~~old~~ \\*literal\\*'),
    ).toEqual([
      { type: 'em', children: [{ type: 'text', value: 'italic' }] },
      { type: 'text', value: ' ' },
      { type: 'em', children: [{ type: 'text', value: 'also' }] },
      { type: 'text', value: ' ' },
      {
        type: 'strong',
        children: [{ type: 'em', children: [{ type: 'text', value: 'both' }] }],
      },
      { type: 'text', value: ' ' },
      { type: 'strike', children: [{ type: 'text', value: 'old' }] },
      { type: 'text', value: ' *literal*' },
    ])
  })

  it('rejects unsafe link protocols', () => {
    expect(parseInlineMarkdown('[click](javascript:alert(1))')).toEqual([
      { type: 'text', value: '[click](javascript:alert(1))' },
    ])
  })

  it('supports balanced parentheses in URLs and formatting inside link labels', () => {
    expect(
      parseInlineMarkdown('[`Course` (v2)](https://example.org/wiki/Test_(1))'),
    ).toEqual([
      {
        type: 'link',
        label: [
          { type: 'code', value: 'Course' },
          { type: 'text', value: ' (v2)' },
        ],
        href: 'https://example.org/wiki/Test_(1)',
      },
    ])
  })
})

describe('block markdown parser', () => {
  it('parses bullet lists, headings, ordered lists, blockquotes, and paragraphs', () => {
    const blocks = parseMarkdownBlocks(
      [
        '## Summary',
        '- **First** item',
        '- [x] Done task',
        '',
        '1. Step one',
        '2. Step two',
        '',
        '> Note line',
        '---',
        'Plain line 1',
        'Plain line 2',
      ].join('\n'),
    )

    expect(blocks).toEqual([
      { type: 'heading', level: 2, text: 'Summary' },
      {
        type: 'ul',
        items: [
          { text: '**First** item', checked: undefined },
          { text: 'Done task', checked: true },
        ],
      },
      { type: 'ol', start: 1, items: ['Step one', 'Step two'] },
      { type: 'blockquote', lines: ['Note line'] },
      { type: 'hr' },
      { type: 'paragraph', lines: ['Plain line 1', 'Plain line 2'] },
    ])
  })

  it('classifies single lines for line-anchored prose', () => {
    expect(parseMarkdownLine('- **Источник:** `viewed_courses`')).toEqual({
      type: 'ul',
      text: '**Источник:** `viewed_courses`',
    })
    expect(parseMarkdownLine('1. First')).toEqual({
      type: 'ol',
      marker: '1',
      text: 'First',
    })
    expect(parseMarkdownLine('### Section')).toEqual({
      type: 'heading',
      level: 3,
      text: 'Section',
    })
  })
})

describe('hasCardMarkdown', () => {
  it('returns false for plain text and snake_case identifiers', () => {
    expect(hasCardMarkdown('')).toBe(false)
    expect(hasCardMarkdown('Plain card text\nSecond line')).toBe(false)
    expect(hasCardMarkdown('viewed_courses and post_filter')).toBe(false)
  })

  it('returns true for inline and block markdown', () => {
    expect(hasCardMarkdown('- **Источник:** `viewed_courses`')).toBe(true)
    expect(hasCardMarkdown('See [PRD-110](https://example.org/PRD-110)')).toBe(
      true,
    )
    expect(hasCardMarkdown('Only `inline` code')).toBe(true)
    expect(hasCardMarkdown('```ts\nconst x = 1\n```')).toBe(true)
  })
})
