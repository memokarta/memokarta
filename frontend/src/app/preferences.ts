import { useEffect } from 'react'
import { create } from 'zustand'
import { useLocale } from '@/lib/locale'

export const useTheme = create<{ theme: string }>(() => ({
  theme: localStorage.getItem('theme') || 'system',
}))

export function usePreferences() {
  const theme = useTheme((state) => state.theme)
  const language = useLocale((state) => state.language)

  useEffect(() => {
    localStorage.setItem('language', language)
    document.documentElement.lang = language
  }, [language])

  useEffect(() => {
    const scheme = matchMedia('(prefers-color-scheme: dark)')

    function applyTheme() {
      const dark = theme === 'dark' || (theme === 'system' && scheme.matches)
      document.documentElement.classList.toggle('dark', dark)
    }

    localStorage.setItem('theme', theme)
    applyTheme()
    scheme.addEventListener('change', applyTheme)

    return () => scheme.removeEventListener('change', applyTheme)
  }, [theme])
}
