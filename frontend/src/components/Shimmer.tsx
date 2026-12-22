import { RefreshCw } from 'lucide-react'
import type { UseQueryResult } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { useText } from '@/lib/locale'

export function Shimmer({ className = '' }: { className?: string }) {
  return <span aria-hidden className={'shimmer ' + className} />
}

export function RowShimmers({ count = 3 }: { count?: number }) {
  return (
    <div className="stack gap-3 py-1" aria-busy="true">
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="row">
          <Shimmer className="size-8 shrink-0 rounded-lg" />
          <div className="stack flex-1 gap-2">
            <Shimmer className="h-3 w-1/2" />
            <Shimmer className="h-2 w-3/4" />
          </div>
        </div>
      ))}
    </div>
  )
}

export function QueryPlaceholder({
  query,
  count,
}: {
  query: Pick<UseQueryResult, 'data' | 'isPending' | 'refetch'>
  count?: number
}) {
  const t = useText()

  if (query.data) return null
  if (query.isPending) return <RowShimmers count={count} />

  return (
    <Button
      type="button"
      size="sm"
      className="self-center"
      variant="ghost"
      onClick={() => void query.refetch()}
    >
      <RefreshCw />
      {t('Refresh', 'Обновить')}
    </Button>
  )
}

export function PageShimmer({ board = false }: { board?: boolean }) {
  if (board) {
    return (
      <div className="dots h-dvh flex flex-col p-4 gap-4" aria-busy="true">
        <div className="between">
          <Shimmer className="h-12 w-56 rounded-2xl" />
          <Shimmer className="h-12 w-40 rounded-2xl" />
        </div>
        <Shimmer className="mt-auto h-14 w-full max-w-xl rounded-2xl self-center" />
      </div>
    )
  }

  return (
    <div className="centered" aria-busy="true">
      <div className="stack w-full max-w-xs">
        <Shimmer className="size-10 rounded-xl" />
        <Shimmer className="h-7 w-2/3" />
        <Shimmer className="h-3 w-full" />
        <Shimmer className="h-11 w-full mt-2 rounded-xl" />
      </div>
    </div>
  )
}
