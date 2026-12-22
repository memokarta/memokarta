import { useEffect, useState } from 'react'
import { Check, Monitor, Moon, Sun } from 'lucide-react'
import { useText } from '@/lib/locale'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

export function ThemeSwitch() {
  const t = useText()
  const themes = [
    { id: 'system', label: t('System', 'Как в системе'), icon: Monitor },
    { id: 'light', label: t('Light', 'Светлая'), icon: Sun },
    { id: 'dark', label: t('Dark', 'Тёмная'), icon: Moon },
  ]

  const [theme, setTheme] = useState(
    () => localStorage.getItem('theme') || 'system',
  )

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
          <DropdownMenuItem key={id} onSelect={() => setTheme(id)}>
            <Icon />
            {label}
            {theme === id && <Check className="ml-auto" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
