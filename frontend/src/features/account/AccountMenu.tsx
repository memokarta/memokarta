import { useState } from 'react'
import { useNavigate } from 'react-router'
import { useMutation, useQuery } from '@tanstack/react-query'
import {
  ChevronDown,
  ChevronRight,
  Laptop,
  Languages,
  LogOut,
  Settings2,
  Shield,
  Smartphone,
  Tablet,
  SunMoon,
} from 'lucide-react'
import { Popover } from 'radix-ui'
import { useTheme } from '@/app/preferences'
import { themeOptions } from '@/app/ThemeSwitch'
import { Avatar, IconButton, Panel } from '@/components/kit'
import { QueryPlaceholder } from '@/components/Shimmer'
import { Button } from '@/components/ui/button'
import type { User } from '@/gen/mind/v1/workspace_pb'
import { workspaceApi } from '@/lib/api'
import { useLocale, useText } from '@/lib/locale'
import { notify, report } from '@/lib/notice'
import { deviceInfo } from './device'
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

  const sessions = devices.data?.sessions.toSorted(
    (a, b) =>
      Number(b.current) - Number(a.current) || b.createdAt - a.createdAt,
  )

  return (
    <Panel
      title={t('Your account', 'Ваш аккаунт')}
      close={close}
      className="account-settings"
    >
      <Identity user={user} />
      <Preferences />
      <hr className="rule" />
      <div className="row">
        <h3>{t('Signed-in devices', 'Активные сеансы')}</h3>
        {sessions && <span className="session-count">{sessions.length}</span>}
      </div>
      <QueryPlaceholder query={devices} />
      {sessions && (
        <ul className="device-list">
          {sessions.map((session) => {
            const device = deviceInfo(session.device)
            const Icon = device.tablet
              ? Tablet
              : device.mobile
                ? Smartphone
                : Laptop

            return (
              <li key={session.id}>
                <details>
                  <summary>
                    <span className="device-symbol">
                      <Icon size={20} strokeWidth={1.7} />
                    </span>
                    <span className="device-info">
                      <strong>
                        {device.name || t('Web browser', 'Браузер')}
                      </strong>
                      <small>{date.format(session.createdAt)}</small>
                      {session.current && (
                        <span className="device-current">
                          {t('This device', 'Этот сеанс')}
                        </span>
                      )}
                    </span>
                    <ChevronDown size={15} />
                  </summary>
                  <p>
                    {session.device ||
                      t('No device information', 'Нет данных об устройстве')}
                  </p>
                </details>
                {!session.current && (
                  <IconButton
                    label={t('End session', 'Завершить сеанс')}
                    disabled={revoke.isPending}
                    aria-busy={
                      revoke.isPending && revoke.variables === session.id
                    }
                    onClick={() => revoke.mutate(session.id)}
                  >
                    <LogOut />
                  </IconButton>
                )}
              </li>
            )
          })}
        </ul>
      )}
      <form method="post" action="/auth/logout">
        <Button variant="ghost" className="session-signout">
          <LogOut />
          {t('Sign out', 'Выйти')}
        </Button>
      </form>
    </Panel>
  )
}

export function AccountMenu({
  user,
  operator = false,
}: {
  user: User
  operator?: boolean
}) {
  const t = useText()
  const navigate = useNavigate()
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
            {operator && (
              <button
                type="button"
                className="account-action row"
                onClick={() => {
                  show(undefined)
                  navigate('/admin')
                }}
              >
                <Shield />
                {t('Admin dashboard', 'Панель администратора')}
                <ChevronRight className="ml-auto" />
              </button>
            )}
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
