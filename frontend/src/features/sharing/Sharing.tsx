import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { RotateCw } from 'lucide-react'
import type { Item } from '@/gen/mind/v1/board_pb'
import { QueryPlaceholder } from '@/components/Shimmer'
import { Button } from '@/components/ui/button'
import { CopyField } from '@/components/kit'
import { boardApi, cache, workspaceApi } from '@/lib/api'
import { useText } from '@/lib/locale'
import { notify, report } from '@/lib/notice'

export function ShareAccess({
  item,
  workspaceId,
  changed,
}: {
  item: Item
  workspaceId: string
  changed: () => void
}) {
  const t = useText()
  const shareable = item.kind === 'board' || item.kind === 'document'
  const [visibility, setVisibility] = useState(item.visibility)
  const [readers, setReaders] = useState(item.readers)
  const [url, setUrl] = useState('')

  const members = useQuery({
    queryKey: ['members', workspaceId],
    queryFn: () => workspaceApi.getMembers({ workspaceId }),
    enabled: item.canManage && visibility === 'restricted',
    staleTime: 0,
  })

  const links = useQuery({
    queryKey: ['links', item.id],
    queryFn: () => boardApi.listShares({ id: item.id }),
    enabled: shareable,
    staleTime: 0,
  })

  const shares = links.data?.shares ?? []
  const enabled = shares.length > 0 && !!links.data?.canCreate
  const activeUrl = url || shares.find((share) => share.url)?.url || ''
  const activeNested = shares.some((share) => share.nested)
  const parentBlocked =
    item.visibility === 'workspace' && !!links.data && !links.data.canCreate
  const canEnable =
    !!links.data?.canCreate ||
    (item.canManage && item.visibility !== 'workspace')

  const save = useMutation({
    mutationFn: () =>
      boardApi.setVisibility({
        id: item.id,
        visibility,
        readers: visibility === 'restricted' ? readers : [],
      }),
    onSuccess() {
      if (visibility !== 'workspace') setUrl('')
      notify(t('Access updated', 'Доступ изменён'))
      changed()
      if (shareable) {
        void cache.invalidateQueries({ queryKey: ['links', item.id] })
      }
    },
    onError: report,
  })

  const enable = useMutation({
    async mutationFn(nested: boolean) {
      const openedWorkspace = item.visibility !== 'workspace'
      const previous = shares.map((share) => share.id)

      if (openedWorkspace) {
        await boardApi.setVisibility({
          id: item.id,
          visibility: 'workspace',
          readers: [],
        })
      }

      try {
        const share = await boardApi.createShare({ id: item.id, nested })

        if (previous.length > 0) {
          await Promise.all(
            previous.map((shareId) => boardApi.revokeShare({ shareId })),
          )
        }

        return share
      } catch (error) {
        if (openedWorkspace) {
          await boardApi
            .setVisibility({
              id: item.id,
              visibility: item.visibility,
              readers: item.visibility === 'restricted' ? item.readers : [],
            })
            .catch(() => {})
        }

        throw error
      }
    },
    onSuccess(share) {
      setUrl(share.url)
      if (item.visibility !== 'workspace') {
        setVisibility('workspace')
        changed()
      }
      void links.refetch()
    },
    onError: report,
  })

  const disable = useMutation({
    mutationFn: () =>
      Promise.all(
        shares.map((share) => boardApi.revokeShare({ shareId: share.id })),
      ),
    onSuccess() {
      setUrl('')
      notify(t('Public link turned off', 'Публичная ссылка отключена'))

      return links.refetch()
    },
    onError: report,
  })

  const busy = save.isPending || enable.isPending || disable.isPending

  return (
    <div className="stack">
      {item.canManage && (
        <section className="stack">
          <h3>{t('Workspace access', 'Доступ в пространстве')}</h3>
          <div className="between">
            <select
              aria-label={t('Who has access', 'У кого есть доступ')}
              value={visibility}
              disabled={busy}
              onChange={(event) => setVisibility(event.target.value)}
            >
              <option value="workspace">
                {t('Workspace members', 'Участники пространства')}
              </option>
              <option value="private">{t('Only me', 'Только я')}</option>
              <option value="restricted">
                {t('Selected members', 'Выбранные участники')}
              </option>
            </select>
            <Button
              variant="outline"
              type="button"
              className="self-stretch h-auto"
              aria-busy={save.isPending}
              disabled={busy || (visibility === 'restricted' && !members.data)}
              onClick={() => save.mutate()}
            >
              {t('Apply', 'Применить')}
            </Button>
          </div>
          {visibility === 'restricted' && <QueryPlaceholder query={members} />}
          {visibility === 'restricted' &&
            members.data?.members
              .filter((m) => m.user!.id !== item.author)
              .map((m) => {
                const user = m.user!

                return (
                  <label className="row" key={user.id}>
                    <input
                      type="checkbox"
                      checked={readers.includes(user.id)}
                      disabled={busy}
                      onChange={(event) =>
                        setReaders(
                          event.target.checked
                            ? [...readers, user.id]
                            : readers.filter((id) => id !== user.id),
                        )
                      }
                    />
                    {user.name}
                  </label>
                )
              })}
          {shareable && enabled && visibility !== 'workspace' && (
            <p className="hint">
              {t(
                'Restricting access turns off the public link.',
                'Ограничение доступа отключит публичную ссылку.',
              )}
            </p>
          )}
        </section>
      )}

      {item.canManage && shareable && <hr className="rule" />}

      {shareable && (
        <section className="stack">
          <QueryPlaceholder query={links} count={1} />
          {links.data && (
            <>
              <div className="between">
                <div className="grid gap-0.5">
                  <h3>{t('Anyone with the link', 'Все, у кого есть ссылка')}</h3>
                  <p className="hint leading-snug">
                    {t('Read-only for guests', 'Просмотр для гостей')}
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={enabled}
                  aria-label={t(
                    'Anyone with the link',
                    'Все, у кого есть ссылка',
                  )}
                  aria-busy={enable.isPending || disable.isPending}
                  disabled={busy || (!enabled && !canEnable)}
                  onClick={() =>
                    enabled ? disable.mutate() : enable.mutate(false)
                  }
                  className={
                    'relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border-0 p-0.5 transition-colors ' +
                    (enabled ? 'bg-primary' : 'bg-input')
                  }
                >
                  <span
                    aria-hidden
                    className={
                      'pointer-events-none block size-5 rounded-full shadow-sm transition-transform ' +
                      (enabled
                        ? 'translate-x-5 bg-primary-foreground'
                        : 'translate-x-0 bg-white')
                    }
                  />
                </button>
              </div>
              {parentBlocked && (
                <p className="hint">
                  {t(
                    'Parent boards must be open to workspace members.',
                    'Родительские доски должны быть открыты участникам пространства.',
                  )}
                </p>
              )}
              {enabled && (
                <>
                  {activeUrl ? (
                    <CopyField value={activeUrl} />
                  ) : (
                    <Button
                      variant="outline"
                      type="button"
                      disabled={busy}
                      aria-busy={enable.isPending}
                      onClick={() => enable.mutate(activeNested)}
                    >
                      <RotateCw />
                      {t('Reset link', 'Обновить ссылку')}
                    </Button>
                  )}
                  {item.kind === 'board' && (
                    <label className="row">
                      <input
                        type="checkbox"
                        checked={activeNested}
                        disabled={busy}
                        onChange={(event) =>
                          enable.mutate(event.target.checked)
                        }
                      />
                      {t('Include nested boards', 'Включить вложенные доски')}
                    </label>
                  )}
                </>
              )}
            </>
          )}
        </section>
      )}
    </div>
  )
}
