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

export function useItemHref() {
  const [params] = useSearchParams()

  return (id: string, notes = false) => '?' + itemParams(
    params,
    id,
    notes,
  )
}
