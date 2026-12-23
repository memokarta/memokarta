import { useEffect } from 'react'

export const APP_TITLE = 'MemoKarta'

export function formatTitle(page?: string | null) {
  const trimmed = page?.trim()

  return trimmed ? `${trimmed} · ${APP_TITLE}` : APP_TITLE
}

export function usePageTitle(page?: string | null) {
  const trimmed = page?.trim()

  useEffect(() => {
    if (!trimmed) return

    document.title = formatTitle(trimmed)

    return () => {
      document.title = APP_TITLE
    }
  }, [trimmed])
}
