import { describe, expect, it } from 'vitest'
import { APP_TITLE, formatTitle } from './title'

describe('formatTitle', () => {
  it('formats a page title with the app name', () => {
    expect(formatTitle('Roadmap')).toBe(`Roadmap · ${APP_TITLE}`)
  })

  it('trims surrounding whitespace', () => {
    expect(formatTitle('  Home  ')).toBe(`Home · ${APP_TITLE}`)
  })

  it('falls back to the app name when empty or missing', () => {
    expect(formatTitle('')).toBe(APP_TITLE)
    expect(formatTitle('   ')).toBe(APP_TITLE)
    expect(formatTitle(undefined)).toBe(APP_TITLE)
    expect(formatTitle(null)).toBe(APP_TITLE)
  })
})
