import { useRef, useState, type KeyboardEvent } from 'react'
import { create } from '@bufbuild/protobuf'
import { ArrowLeftRight, ChevronLeft, ChevronRight, Ellipsis, Pencil, Plus, Trash2 } from 'lucide-react'
import { IconButton } from '@/components/kit'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { PanelTabSchema, type Placement } from '@/gen/mind/v1/board_pb'
import { useText } from '@/lib/locale'
import { warn } from '@/lib/notice'
import type { CardNode } from './Card'
import './tab-view.css'

export function TabView({ data }: { data: CardNode['data'] }) {
  const t = useText()
  const { place, item, editable, switchTab, setTabs, currentTab } = data
  const { tabs } = place
  const index = tabs.findIndex((tab) => tab.id === currentTab)
  const [renaming, rename] = useState<string>()
  const strip = useRef<HTMLDivElement>(null)
  const active = tabs[index]
  const label = item.content?.title || t('Tabbed frame', 'Область с вкладками')

  function focusTab(id: string) {
    switchTab(id)
    requestAnimationFrame(() => {
      const current = strip.current?.querySelector<HTMLButtonElement>('[aria-selected=true]')

      current?.focus({ preventScroll: true })
      if (current && strip.current) {
        const rail = strip.current
        const left = current.offsetLeft - rail.scrollLeft

        if (left < 0) rail.scrollLeft += left
        else if (left + current.offsetWidth > rail.clientWidth) {
          rail.scrollLeft += left + current.offsetWidth - rail.clientWidth
        }
      }
    })
  }

  function add() {
    const id = crypto.randomUUID()
    const label = t('Tab', 'Вкладка') + ' ' + (tabs.length + 1)

    setTabs([...tabs, create(PanelTabSchema, { id, label })])
    switchTab(id)
    rename(id)
  }

  function saveName(id: string, value: string) {
    const next = value.trim()

    rename(undefined)

    if (!next || tabs.find((entry) => entry.id === id)?.label === next) return

    setTabs(tabs.map((entry) => entry.id === id ? { ...entry, label: next } : entry))
  }

  function move(to: number) {
    const next = tabs.slice()

    next.splice(
      to,
      0,
      ...next.splice(index, 1),
    )
    setTabs(next)
  }

  function remove() {
    if (data.members) {
      warn(t(
        'Move cards out of this tab before removing it.',
        'Сначала переместите карточки из этой вкладки.',
      ))

      return
    }

    const remaining = tabs.filter((tab) => tab.id !== currentTab)

    setTabs(remaining)
    switchTab(remaining[Math.max(0, index - 1)].id)
  }

  function keydown(event: KeyboardEvent) {
    const directions: Record<string, number> = {
      ArrowLeft: (index + tabs.length - 1) % tabs.length,
      ArrowRight: (index + 1) % tabs.length,
      Home: 0,
      End: tabs.length - 1,
    }

    if (!Object.hasOwn(directions, event.key)) return

    event.preventDefault()
    event.stopPropagation()
    focusTab(tabs[directions[event.key]].id)
  }

  if (!active) return null

  return (
    <>
      <div className="panel-header" onClick={(event) => event.stopPropagation()}>
        <div
          ref={strip}
          className="panel-tabs nowheel nodrag nopan"
          role="tablist"
          aria-label={label}
          onKeyDown={keydown}
        >
          {tabs.map((tab) => renaming === tab.id && editable ? (
            <input
              key={tab.id}
              autoFocus
              maxLength={120}
              aria-label={t('Tab name', 'Название вкладки')}
              defaultValue={tab.label}
              onFocus={(event) => event.currentTarget.select()}
              onBlur={(event) => saveName(tab.id, event.target.value)}
              onKeyDown={(event) => {
                event.stopPropagation()

                if (event.key === 'Enter') event.currentTarget.blur()
                if (event.key === 'Escape') {
                  event.currentTarget.value = tab.label
                  event.currentTarget.blur()
                }
              }}
            />
          ) : (
            <button
              type="button"
              role="tab"
              aria-selected={tab.id === currentTab}
              aria-controls={'tab-area-' + place.id}
              tabIndex={tab.id === currentTab ? 0 : -1}
              key={tab.id}
              title={tab.label}
              onClick={() => focusTab(tab.id)}
              onDoubleClick={() => editable && rename(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>
        {editable && (
          <div className="panel-actions nodrag nopan">
            <IconButton
              label={t('New tab', 'Новая вкладка')}
              disabled={tabs.length >= 24}
              onClick={add}
            >
              <Plus />
            </IconButton>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <IconButton label={t('Tab options', 'Меню вкладки')}>
                  <Ellipsis />
                </IconButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent onCloseAutoFocus={(event) => event.preventDefault()}>
                <DropdownMenuItem onSelect={() => rename(active.id)}>
                  <Pencil />
                  {t('Rename tab', 'Переименовать вкладку')}
                </DropdownMenuItem>
                <DropdownMenuItem disabled={index === 0} onSelect={() => move(index - 1)}>
                  <ChevronLeft />
                  {t('Move left', 'Сдвинуть влево')}
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={index === tabs.length - 1}
                  onSelect={() => move(index + 1)}
                >
                  <ChevronRight />
                  {t('Move right', 'Сдвинуть вправо')}
                </DropdownMenuItem>
                <DropdownMenuItem disabled={tabs.length === 1} onSelect={remove}>
                  <Trash2 />
                  {t('Remove tab', 'Удалить вкладку')}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        )}
      </div>
      <div
        id={'tab-area-' + place.id}
        role="tabpanel"
        aria-label={active.label}
        aria-owns={data.members || undefined}
        className="tab-area"
      >
        {!data.members && editable && (
          <span>{t('Drag cards here', 'Перетащите карточки сюда')}</span>
        )}
      </div>
    </>
  )
}

export function MoveToTab({
  panel,
  current,
  move,
}: {
  panel: Placement
  current: string
  move: (id: string) => void
}) {
  const t = useText()

  if (panel.tabs.length < 2) return null

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton label={t('Move to tab', 'Переместить на вкладку')}>
          <ArrowLeftRight />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top">
        {panel.tabs.map((tab) => (
          <DropdownMenuItem
            key={tab.id}
            disabled={tab.id === current}
            onSelect={() => move(tab.id)}
          >
            {tab.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
