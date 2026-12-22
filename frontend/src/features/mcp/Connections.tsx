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
  workspaceId: string
  workspaceName: string
  origin: string
  close: () => void
}

export function Connections({
  workspaceId,
  workspaceName,
  origin,
  close,
}: Props) {
  const t = useText()
  const labels = scopeNames(t)
  const [name, setName] = useState('')
  const [scopes, choose] = useState(['knowledge:read'])
  const connections = useQuery({
    queryKey: ['mcp', workspaceId],
    queryFn: () => mcpApi.listConnections({ workspaceId }),
    staleTime: 0,
  })
  const create = useMutation({
    mutationFn: () => mcpApi.createToken({ workspaceId, name, scopes }),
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
          'Add this address to your MCP client. When your browser opens, choose',
          'Добавьте этот адрес в клиент MCP. Когда откроется браузер, выберите',
        )}{' '}
        <strong className="break-words">{workspaceName}</strong>.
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
                'This includes private items you can see in this workspace. The token expires in 90 days.',
                'Клиент получит доступ в том числе к видимым вам личным материалам этого пространства. Токен действует 90 дней.',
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
