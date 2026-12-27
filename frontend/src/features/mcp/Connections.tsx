import type { Workspace } from '@/gen/mind/v1/workspace_pb'
import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { ChevronDown, KeyRound, Plug, Unplug } from 'lucide-react'
import { CopyField, IconButton, Panel } from '@/components/kit'
import { QueryPlaceholder } from '@/components/Shimmer'
import { Button } from '@/components/ui/button'
import { mcpApi } from '@/lib/api'
import { useText } from '@/lib/locale'
import { report } from '@/lib/notice'
import { Permissions, scopeNames } from './Permissions'

type Props = {
  userId: string
  spaces: Workspace[]
  origin: string
  close: () => void
}

export function Connections({ userId, spaces, origin, close }: Props) {
  const t = useText()
  const labels = scopeNames(t)
  const [name, setName] = useState('')
  const [scopes, choose] = useState(['knowledge:read'])
  const connections = useQuery({
    queryKey: ['mcp', userId],
    queryFn: () => mcpApi.listConnections({}),
    staleTime: 0,
  })
  const create = useMutation({
    mutationFn: () => mcpApi.createToken({ name, scopes }),
    gcTime: 0,
    onSuccess() {
      setName('')
      choose(['knowledge:read'])
      void connections.refetch()
    },
    onError: report,
  })
  const revoke = useMutation({
    mutationFn: (id: string) => mcpApi.revokeConnection({ id }),
    onSuccess() {
      create.reset()

      return connections.refetch()
    },
    onError: report,
  })

  return (
    <Panel title={t('MCP connections', 'Подключения MCP')} close={close}>
      <p className="hint">
        {t(
          'Add this address to your MCP client and sign in with your account. Access follows your permissions in current and future workspaces you can edit.',
          'Добавьте адрес в клиент MCP и войдите в свой аккаунт. Клиент получит доступ ко всем пространствам, где вы можете редактировать материалы сейчас или сможете в будущем.',
        )}
      </p>
      <CopyField value={origin + '/mcp'} />
      <details className="group rounded-xl border p-3">
        <summary className="row font-medium">
          <KeyRound size={16} />
          {t('Create a manual access token', 'Создать токен вручную')}
          <ChevronDown size={16} className="ml-auto group-open:rotate-180" />
        </summary>
        {create.data ? (
          <div className="stack mt-4">
            <p className="hint">
              {t(
                'Copy this token now. It is shown only once. Use it as the Bearer token in your client.',
                'Скопируйте токен сейчас. Он показывается один раз. Укажите его в клиенте как Bearer-токен.',
              )}
            </p>
            <CopyField value={create.data.token} />
            <Button variant="outline" onClick={() => create.reset()}>
              {t('Done', 'Готово')}
            </Button>
          </div>
        ) : (
          <form
            className="stack mt-4"
            onSubmit={(event) => {
              event.preventDefault()
              create.mutate()
            }}
          >
            <label className="field">
              {t('Connection name', 'Название подключения')}
              <input
                required
                value={name}
                onChange={(event) => setName(event.target.value)}
                maxLength={120}
              />
            </label>
            <Permissions scopes={scopes} choose={choose} />
            <p className="hint">
              {t(
                'This includes private items you can see in every workspace you can edit. The token expires in 90 days.',
                'Клиент также увидит доступные вам личные материалы в этих пространствах. Токен действует 90 дней.',
              )}
            </p>
            <Button
              type="submit"
              aria-busy={create.isPending}
              disabled={create.isPending || !name.trim()}
            >
              {t('Create token', 'Создать токен')}
            </Button>
          </form>
        )}
      </details>
      <hr className="rule" />
      <h3>{t('My connections', 'Мои подключения')}</h3>
      <QueryPlaceholder query={connections} />
      {connections.data?.connections.length === 0 && (
        <p className="hint">
          {t('No connections yet.', 'Подключений пока нет.')}
        </p>
      )}
      {connections.data?.connections.map((connection) => (
        <div key={connection.id} className="between">
          <div className="min-w-0">
            <p className="row font-semibold">
              <Plug size={16} />
              <span className="truncate">{connection.name}</span>
            </p>
            <small>
              {connection.restrictedWorkspaceId
                ? spaces.find(
                    (space) => space.id === connection.restrictedWorkspaceId,
                  )?.name
                : t(
                    'All editable workspaces',
                    'Все пространства с правом редактирования',
                  )}
              {' · '}
              {connection.scopes.map((scope) => labels[scope]).join(' · ')}
            </small>
          </div>
          <IconButton
            label={t('Disconnect', 'Отключить') + ' ' + connection.name}
            disabled={revoke.isPending}
            aria-busy={revoke.isPending && revoke.variables === connection.id}
            onClick={() => {
              const message = t(
                `Revoke access for ${connection.name}?`,
                `Отозвать доступ для «${connection.name}»?`,
              )

              if (confirm(message)) revoke.mutate(connection.id)
            }}
          >
            <Unplug />
          </IconButton>
        </div>
      ))}
    </Panel>
  )
}
