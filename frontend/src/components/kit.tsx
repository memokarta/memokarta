import type { ComponentProps, ReactNode } from 'react'
import { LoaderCircle } from 'lucide-react'
import icon from '../../../assets/icon.svg'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { useText } from '@/lib/locale'
import { describe, notify } from '@/lib/notice'

export function Mark() {
  return <img className="mark" src={icon} width={32} height={32} alt="MIND" />
}

export function Avatar({ name }: { name: string }) {
  const initials = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join('')

  return (
    <span className="avatar" aria-hidden>
      {initials.toUpperCase()}
    </span>
  )
}

type IconProps = ComponentProps<typeof Button> & {
  label: string
  shortcut?: string
}

export function shortcutLabel(value: string) {
  return /Mac|iPhone|iPad/.test(navigator.platform)
    ? value
    : value.replace('⌘', 'Ctrl').replace('⇧', 'Shift')
}

export function IconButton({ label, shortcut, ...props }: IconProps) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={label} {...props} />
      </TooltipTrigger>
      <TooltipContent>
        {label} {shortcut && <kbd>{shortcutLabel(shortcut)}</kbd>}
      </TooltipContent>
    </Tooltip>
  )
}

type Overlay = {
  title: string
  close: () => void
  children: ReactNode
  className?: string
}

export function Modal({ title, close, children, className }: Overlay) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <DialogContent aria-describedby={undefined} className={className}>
        <DialogTitle className="pr-8">{title}</DialogTitle>
        {children}
      </DialogContent>
    </Dialog>
  )
}

export function Panel({ title, close, children, className }: Overlay) {
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <SheetContent
        aria-describedby={undefined}
        className={'panel ' + (className ?? '')}
      >
        <SheetTitle className="pr-8">{title}</SheetTitle>
        {children}
      </SheetContent>
    </Sheet>
  )
}

export function Loading() {
  const t = useText()

  return (
    <div className="centered">
      <LoaderCircle
        aria-label={t('Loading', 'Загрузка')}
        className="animate-spin"
      />
    </div>
  )
}

export function Failure({ error }: { error: unknown }) {
  const t = useText()

  return (
    <div className="centered">
      <Mark />
      <p>{describe(error, t)}</p>
      <Button asChild>
        <a href="/">{t('Return home', 'На главную')}</a>
      </Button>
    </div>
  )
}

export function CopyField({ value }: { value: string }) {
  const t = useText()

  return (
    <div className="flex gap-2">
      <input
        readOnly
        value={value}
        onFocus={(event) => event.target.select()}
        aria-label={t('Copy value', 'Скопировать значение')}
      />
      <Button
        type="button"
        onClick={async (event) => {
          const field = event.currentTarget
            .previousElementSibling as HTMLInputElement
          field.select()

          try {
            await navigator.clipboard.writeText(value)
            notify(t('Copied', 'Скопировано'))
          } catch {
            field.focus()
          }
        }}
      >
        {t('Copy', 'Копировать')}
      </Button>
    </div>
  )
}
