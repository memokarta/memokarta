import { createContext, createElement, useCallback, useContext, type ReactNode } from 'react'
import { useSearchParams } from 'react-router'

// An inspector is a view over the current board. Keep frame, tab and fit
// parameters when linking to another item or closing a deep link.
export function itemParams(
  current: URLSearchParams,
  id?: string,
  notes = false,
) {
  const next = new URLSearchParams(current)

  if (id) next.set('item', id)
  else next.delete('item')

  if (notes) next.set('notes', '1')
  else next.delete('notes')

  return next
}

// Share the base query string (without item/notes) once per canvas so opening
// or closing the inspector never re-renders every card on the board.
const BaseQueryContext = createContext<string | null>(null)

export function ItemLocationProvider({ children }: { children: ReactNode }) {
  const [params] = useSearchParams()
  const base = itemParams(params).toString()

  return createElement(BaseQueryContext, { value: base }, children)
}

export function useItemHref() {
  const provided = useContext(BaseQueryContext)

  return useCallback(
    (id: string, notes = false) => {
      if (provided !== null) {
        const prefix = provided ? `?${provided}&` : '?'
        const encoded = encodeURIComponent(id)

        return notes ? `${prefix}item=${encoded}&notes=1` : `${prefix}item=${encoded}`
      }

      const search = typeof window !== 'undefined' ? window.location.search : ''

      return '?' + itemParams(new URLSearchParams(search), id, notes)
    },
    [provided],
  )
}
