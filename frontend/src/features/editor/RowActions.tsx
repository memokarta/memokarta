import { ArrowDown, ArrowUp, X } from 'lucide-react'
import { IconButton } from '@/components/kit'
import { useText } from '@/lib/locale'

export function RowActions<T>({
  entries,
  index,
  change,
  remove,
}: {
  entries: T[]
  index: number
  change: (entries: T[]) => void
  remove?: string
}) {
  const t = useText()

  function move(to: number) {
    const next = entries.slice()

    next.splice(
      to,
      0,
      ...next.splice(index, 1),
    )
    change(next)
  }

  return (
    <div className="row-actions">
      {entries.length > 1 && (
        <>
          <IconButton
            type="button"
            label={t('Move up', 'Поднять')}
            disabled={!index}
            onClick={() => move(index - 1)}
          >
            <ArrowUp />
          </IconButton>
          <IconButton
            type="button"
            label={t('Move down', 'Опустить')}
            disabled={index === entries.length - 1}
            onClick={() => move(index + 1)}
          >
            <ArrowDown />
          </IconButton>
        </>
      )}
      {remove && (
        <IconButton
          type="button"
          label={remove}
          onClick={() => change(entries.filter((_, i) => i !== index))}
        >
          <X />
        </IconButton>
      )}
    </div>
  )
}
