import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/kit'
import { Shimmer } from '@/components/Shimmer'
import type { Item } from '@/gen/mind/v1/board_pb'
import { boardApi } from '@/lib/api'
import { useText } from '@/lib/locale'
import { title, type Kind } from '../board/model'
import { Search } from '../search/Search'

type Props = {
  workspaceId: string
  exclude: string
  label: string
  allowed?: Kind[]
  value?: string
  change: (item?: Item) => void
}

export function TargetPicker({
  workspaceId,
  exclude,
  label,
  value,
  allowed,
  change,
}: Props) {
  const t = useText()
  const [choosing, choose] = useState(false)
  const { data, isPending } = useQuery({
    queryKey: ['item', value],
    queryFn: () => boardApi.getItem({ id: value! }),
    enabled: Boolean(value),
  })

  return (
    <div className="target-picker">
      <span>{label}</span>
      <Button
        type="button"
        variant="outline"
        size="sm"
        aria-label={label}
        onClick={() => choose(true)}
      >
        <Link2 />
        {value && isPending ? (
          <Shimmer className="w-24 h-3" />
        ) : (
          <span className="truncate">
            {data?.item ? title(data.item, t) : t('Choose', 'Выбрать')}
          </span>
        )}
      </Button>
      {value && (
        <IconButton
          type="button"
          label={t('Remove link', 'Убрать ссылку') + ' ' + label}
          onClick={() => change(undefined)}
        >
          <X />
        </IconButton>
      )}
      {choosing && (
        <Search
          workspaceId={workspaceId}
          exclude={exclude}
          allowedKinds={allowed}
          close={() => choose(false)}
          open={(item) => {
            choose(false)
            change(item)
          }}
        />
      )}
    </div>
  )
}
