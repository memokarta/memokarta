import { useTheme } from './preferences'
import { Check, Monitor, Moon, Sun } from 'lucide-react'
import { useText, type Translate } from '@/lib/locale'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

export function themeOptions(t: Translate) {
  return [
    { id: 'system', label: t('System', 'Как в системе'), icon: Monitor },
    { id: 'light', label: t('Light', 'Светлая'), icon: Sun },
    { id: 'dark', label: t('Dark', 'Тёмная'), icon: Moon },
  ]
}

export function ThemeSwitch() {
  const t = useText()
  const themes = themeOptions(t)
  const theme = useTheme((state) => state.theme)

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t('Theme', 'Тема оформления')}
          className="text-muted-foreground"
        >
          <Moon className="dark:hidden" />
          <Sun className="hidden dark:block" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {themes.map(({ id, icon: Icon, label }) => (
          <DropdownMenuItem
            key={id}
            onSelect={() => useTheme.setState({ theme: id })}
          >
            <Icon />
            {label}
            {theme === id && <Check className="ml-auto" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
