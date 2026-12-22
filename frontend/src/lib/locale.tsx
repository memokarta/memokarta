import { create } from 'zustand'
import { Button } from '@/components/ui/button'

export type Language = 'en' | 'ru'
export type Translate = (english: string, russian: string) => string

const translators: Record<Language, Translate> = {
  en: (english) => english,
  ru: (_, russian) => russian,
}

const language =
  globalThis.window?.localStorage.getItem('language') ||
  globalThis.navigator?.language ||
  'en'

export const useLocale = create<{ language: Language }>(() => ({
  language: language.startsWith('ru') ? 'ru' : 'en',
}))

export function useText() {
  return useLocale((state) => translators[state.language])
}

export function Localized({ en, ru }: { en: string; ru: string }) {
  const t = useText()

  return t(en, ru)
}

export function LanguageSwitch() {
  const current = useLocale((state) => state.language)
  const next = current === 'en' ? 'ru' : 'en'

  return (
    <Button
      variant="ghost"
      size="sm"
      aria-label={next === 'ru' ? 'Русский' : 'English'}
      onClick={() => useLocale.setState({ language: next })}
    >
      {next.toUpperCase()}
    </Button>
  )
}
