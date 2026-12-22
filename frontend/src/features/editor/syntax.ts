import type { ThemedToken } from 'shiki/core'

export type Highlight = (text: string) => ThemedToken[][] | undefined

export async function languages() {
  const { bundledLanguagesInfo } = await import('shiki/langs')

  return bundledLanguagesInfo
}

async function createSyntax() {
  const [core, engine] = await Promise.all([
    import('shiki/core'),
    import('shiki/engine/javascript'),
  ])

  return core.createHighlighterCore({
    engine: engine.createJavaScriptRegexEngine(),
    themes: [core.createCssVariablesTheme({ name: 'mind' })],
    langs: [],
  })
}

let syntax: ReturnType<typeof createSyntax> | undefined

// Only bundled grammars can be imported. Never resolve a user value as a URL.
export async function loadSyntax(language: string): Promise<Highlight | null> {
  const key = language.trim().toLowerCase()

  if (!key || key === 'text' || key === 'plaintext') return null

  try {
    const grammar = (await languages()).find(
      ({ id, aliases }) => id === key || aliases?.includes(key),
    )

    if (!grammar) return null

    syntax ??= createSyntax()

    const highlighter = await syntax

    if (!highlighter.getLoadedLanguages().includes(grammar.id)) {
      await highlighter.loadLanguage(grammar.import())
    }

    return (text) => {
      try {
        return highlighter.codeToTokensBase(text, {
          lang: grammar.id,
          theme: 'mind',
          tokenizeMaxLineLength: 4096,
          tokenizeTimeLimit: 250,
        })
      } catch {
        return undefined
      }
    }
  } catch {
    // Unsupported engines and offline grammar chunks still allow reading and editing.
    return null
  }
}
