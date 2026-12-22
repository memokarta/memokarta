import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import {
  ChevronRight,
  Languages,
  LogOut,
  Settings2,
  SunMoon,
} from 'lucide-react'
import { Popover } from 'radix-ui'
import { useTheme } from '@/app/preferences'
import { themeOptions } from '@/app/ThemeSwitch'
import { Avatar, Panel } from '@/components/kit'
import { QueryPlaceholder } from '@/components/Shimmer'
import { Button } from '@/components/ui/button'
import type { User } from '@/gen/mind/v1/workspace_pb'
import { workspaceApi } from '@/lib/api'
import { useLocale, useText } from '@/lib/locale'
import { notify, report } from '@/lib/notice'
import './account-menu.css'

function Identity({ user }: { user: User }) {
  return (
    <div className="account-identity row">
      <Avatar name={user.name} />
      <div className="min-w-0">
        <p className="truncate" title={user.name}>
          {user.name}
        </p>
        <small className="block truncate" title={user.email}>
          {user.email}
        </small>
      </div>
    </div>
  )
}

function Preferences() {
  const t = useText()
  const theme = useTheme((state) => state.theme)
  const language = useLocale((state) => state.language)
  const languages = [
    { id: 'en', name: 'English' },
    { id: 'ru', name: 'Русский' },
  ] as const

  return (
    <div className="account-preferences">
      <div className="row">
        <Languages />
        <span>{t('Language', 'Язык')}</span>
        <div role="group" aria-label={t('Language', 'Язык')}>
          {languages.map(({ id, name }) => (
            <button
              type="button"
              key={id}
              lang={id}
              aria-pressed={language === id}
              aria-label={name}
              onClick={() => useLocale.setState({ language: id })}
            >
              {id.toUpperCase()}
            </button>
          ))}
        </div>
      </div>
      <div className="row">
        <SunMoon />
        <span>{t('Appearance', 'Оформление')}</span>
        <div role="group" aria-label={t('Theme', 'Тема оформления')}>
          {themeOptions(t).map(({ id, label, icon: Icon }) => (
            <button
              type="button"
              key={id}
              title={label}
              aria-label={label}
              aria-pressed={theme === id}
              onClick={() => useTheme.setState({ theme: id })}
            >
              <Icon size={16} />
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}

function Sessions({ user, close }: { user: User; close: () => void }) {
  const t = useText()
  const date = new Intl.DateTimeFormat(t('en', 'ru'), {
    dateStyle: 'medium',
    timeStyle: 'short',
  })
  const devices = useQuery({
    queryKey: ['sessions'],
    queryFn: () => workspaceApi.listSessions({}),
    staleTime: 0,
  })
  const revoke = useMutation({
    mutationFn: (id: string) => workspaceApi.revokeSession({ id }),
    onSuccess() {
      notify(t('Signed out', 'Сеанс завершён'))

      return devices.refetch()
    },
    onError: report,
  })

  return (
    <Panel title={t('Your account', 'Ваш аккаунт')} close={close}>
      <Identity user={user} />
      <Preferences />
      <hr className="rule" />
      <h3>{t('Signed-in devices', 'Активные сеансы')}</h3>
      <QueryPlaceholder query={devices} />
      {devices.data?.sessions.map((session) => (
        <div className="stack gap-1" key={session.id}>
          <div className="between">
            <strong className="text-sm">
              {date.format(session.createdAt)}
            </strong>
            {session.current ? (
              <small>{t('This device', 'Этот сеанс')}</small>
            ) : (
              <Button
                variant="outline"
                size="sm"
                disabled={revoke.isPending}
                aria-busy={revoke.isPending && revoke.variables === session.id}
                onClick={() => revoke.mutate(session.id)}
              >
                {t('End session', 'Завершить')}
              </Button>
            )}
          </div>
          <small className="break-words">{session.device}</small>
        </div>
      ))}
      <form method="post" action="/auth/logout">
        <Button variant="outline" className="w-full">
          <LogOut />
          {t('Sign out', 'Выйти')}
        </Button>
      </form>
    </Panel>
  )
}

export function AccountMenu({ user }: { user: User }) {
  const t = useText()
  const [view, show] = useState<'account' | 'settings'>()
  const account = t('Account', 'Аккаунт')

  return (
    <>
      <Popover.Root
        open={view === 'account'}
        onOpenChange={(open) => show(open ? 'account' : undefined)}
      >
        <Popover.Trigger aria-label={account} className="rounded-full">
          <Avatar name={user.name} />
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content
            className="account-menu"
            align="end"
            sideOffset={14}
            collisionPadding={10}
            aria-label={account}
          >
            <Identity user={user} />
            <hr className="rule" />
            <button
              type="button"
              className="account-action row"
              onClick={() => show('settings')}
            >
              <Settings2 />
              {t('Account settings', 'Настройки аккаунта')}
              <ChevronRight className="ml-auto" />
            </button>
            <Preferences />
            <hr className="rule" />
            <form action="/auth/logout" method="post">
              <button type="submit" className="account-action row">
                <LogOut />
                {t('Sign out', 'Выйти')}
              </button>
            </form>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
      {view === 'settings' && (
        <Sessions user={user} close={() => show(undefined)} />
      )}
    </>
  )
}
