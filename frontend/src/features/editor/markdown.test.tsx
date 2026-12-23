import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
import { ItemLocationProvider } from '../board/itemLocation'
import { hasCardMarkdown, hasMultiLineGfm, MarkdownView } from './markdown'

function render(text: string, share?: string) {
  return renderToStaticMarkup(
    <MemoryRouter>
      <ItemLocationProvider>
        <MarkdownView text={text} share={share} />
      </ItemLocationProvider>
    </MemoryRouter>,
  )
}

describe('MarkdownView (GFM + document-parity features)', () => {
  it('renders bold, inline code, nested bold+code, lists, and links', () => {
    const html = render(
      [
        '- **Источник:** таблица `viewed_courses` ([PRD-110](https://artintrovert.youtrack.cloud/issue/PRD-110))',
        '- До **5 параллельных `GET`** на открытие',
      ].join('\n'),
    )

    expect(html).toContain('<ul>')
    expect(html).toContain('<strong>Источник:</strong>')
    expect(html).toContain('<code class="md-code">viewed_courses</code>')
    expect(html).toContain('<strong>5 параллельных <code class="md-code">GET</code></strong>')
    expect(html).toContain(
      'href="https://artintrovert.youtrack.cloud/issue/PRD-110"',
    )
    expect(html).not.toContain('<em>')
  })

  it('does not italicize snake_case identifiers', () => {
    const html = render('viewed_courses, dense_vector, post_filter')

    expect(html).toContain('viewed_courses, dense_vector, post_filter')
    expect(html).not.toContain('<em>')
  })

  it('renders GFM tables, task lists, strikethrough, and footnotes', () => {
    const html = render(
      [
        '| Service | Status |',
        '| --- | :---: |',
        '| API | ~~old~~ **live**[^1] |',
        '',
        '- [x] Indexed',
        '- [ ] Verified',
        '',
        '[^1]: Rollout note',
      ].join('\n'),
    )

    expect(html).toContain('<div class="md-table-wrap"><table>')
    expect(html).toContain('<th')
    expect(html).toContain('<del>old</del>')
    expect(html).toContain('<strong>live</strong>')
    expect(html).toContain('type="checkbox"')
    expect(html).toContain('checked=""')
    expect(html).toContain('Rollout note')
  })

  it('renders safe HTML (<kbd>, <mark>, <u>, <details>) and strips unsafe HTML/JS', () => {
    const html = render(
      [
        'Press <kbd>Cmd</kbd>+<mark>K</mark> <u>now</u>.',
        '',
        '<details><summary>More</summary>',
        '',
        'Hidden **detail**',
        '</details>',
        '',
        '<script>alert(1)</script>',
        '',
        '[bad](javascript:alert(1))',
      ].join('\n'),
    )

    expect(html).toContain('<kbd>Cmd</kbd>')
    expect(html).toContain('<mark>K</mark>')
    expect(html).toContain('<u>now</u>')
    expect(html).toContain('<details class="md-details nodrag">')
    expect(html).toContain('<summary>More</summary>')
    expect(html).not.toContain('<script>')
    expect(html).not.toContain('javascript:')
  })

  it('renders mind://item links as card references', () => {
    const id = '11111111-2222-3333-4444-555555555555'
    const html = render(`See [Spec](mind://item/${id})`)

    expect(html).toContain('class="card-reference nodrag"')
    expect(html).toContain(id)
  })
})

describe('hasCardMarkdown / hasMultiLineGfm', () => {
  it('ignores plain text and snake_case identifiers', () => {
    expect(hasCardMarkdown('')).toBe(false)
    expect(hasCardMarkdown('Plain card text\nSecond line')).toBe(false)
    expect(hasCardMarkdown('viewed_courses and post_filter')).toBe(false)
  })

  it('detects GFM, inline markdown, safe HTML, and fenced blocks', () => {
    expect(hasCardMarkdown('- **Источник:** `viewed_courses`')).toBe(true)
    expect(hasCardMarkdown('| a | b |\n| --- | --- |\n| 1 | 2 |')).toBe(true)
    expect(hasCardMarkdown('Press <kbd>Enter</kbd>')).toBe(true)
    expect(hasCardMarkdown('Note[^1]\n\n[^1]: ref')).toBe(true)
    expect(hasCardMarkdown('```ts\nconst x = 1\n```')).toBe(true)
    expect(hasMultiLineGfm('| a | b |\n| --- | --- |\n| 1 | 2 |')).toBe(true)
    expect(hasMultiLineGfm('<details><summary>x</summary>y</details>')).toBe(
      true,
    )
    expect(hasMultiLineGfm('- **Item**')).toBe(false)
  })
})
