import { Cloud, Columns3, Layers } from 'lucide-react'
import { useSearchParams } from 'react-router'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import type { Board } from '@/gen/mind/v1/board_pb'
import { useText } from '@/lib/locale'
import { title } from '../model'

export function ViewMenu({ board }: { board: Board }) {
  const t = useText()
  const [, navigate] = useSearchParams()
  const groups = board.placements.filter((p) => p.collectionLayout && !p.tabId)

  if (!groups.some((group) => group.collectionView)) return null

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          size="icon"
          variant="ghost"
          aria-label={t('Collection views', 'Виды коллекций')}
        >
          <Layers />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {groups
          .sort((a, b) => a.x - b.x || a.y - b.y)
          .map((group) => {
            const source = board.items.find((item) => item.id === group.itemId)

            if (!source) return null

            const Icon = group.collectionLayout === 'cloud' ? Cloud : Columns3

            return (
              <DropdownMenuItem
                key={group.id}
                onSelect={() => navigate({ view: group.id })}
              >
                <Icon />
                <span className="truncate max-w-64">
                  {group.collectionView?.name || title(source, t)}
                </span>
              </DropdownMenuItem>
            )
          })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
