import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Link2, Trash2 } from 'lucide-react'
import type { Item } from '@/gen/mind/v1/board_pb'
import { QueryPlaceholder } from '@/components/Shimmer'
import { Button } from '@/components/ui/button'
import { CopyField, IconButton } from '@/components/kit'
import { boardApi, cache, workspaceApi } from '@/lib/api'
import { useText } from '@/lib/locale'
import { notify, report } from '@/lib/notice'

export function Privacy({
  item,
  workspaceId,
  changed,
}: {
  item: Item
  workspaceId: string
  changed: () => void
}) {
  const t = useText()
  const [visibility, setVisibility] = useState(item.visibility)
  const [readers, setReaders] = useState(item.readers)
  const members = useQuery({
    queryKey: ['members', workspaceId],
    queryFn: () => workspaceApi.getMembers({ workspaceId }),
    enabled: visibility === 'restricted',
    staleTime: 0,
  })

  const save = useMutation({
    mutationFn: () =>
      boardApi.setVisibility({
        id: item.id,
        visibility,
        readers: visibility === 'restricted' ? readers : [],
      }),
    onSuccess() {
      notify(t('Access updated', 'Доступ изменён'))
      changed()
      void cache.invalidateQueries({ queryKey: ['links', item.id] })
    },
    onError: report,
  })

  return (
    <section className="stack">
      <div className="between">
        <select
          aria-label={t('Who has access', 'У кого есть доступ')}
          value={visibility}
          disabled={save.isPending}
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
          aria-busy={save.isPending}
          disabled={
            save.isPending || (visibility === 'restricted' && !members.data)
          }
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
                  disabled={save.isPending}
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
      <p className="hint">
        {t(
          'Restricting access turns off public links to this item and everything inside it.',
          'Если ограничить доступ, публичные ссылки на объект и его содержимое перестанут работать.',
        )}
      </p>
    </section>
  )
}

export function Sharing({ item }: { item: Item }) {
  const t = useText()
  const [nested, setNested] = useState(false)
  const [url, setUrl] = useState('')
  const links = useQuery({
    queryKey: ['links', item.id],
    queryFn: () => boardApi.listShares({ id: item.id }),
    staleTime: 0,
  })
  const { data } = links
  const create = useMutation({
    mutationFn: () => boardApi.createShare({ id: item.id, nested }),
    onSuccess(share) {
      setUrl(share.url)
      void links.refetch()
    },
    onError: report,
  })
  const revoke = useMutation({
    mutationFn: (shareId: string) => boardApi.revokeShare({ shareId }),
    onSuccess() {
      setUrl('')

      return links.refetch()
    },
    onError: report,
  })
  const busy = create.isPending || revoke.isPending

  return (
    <section className="stack">
      <h3>{t('Public links', 'Публичные ссылки')}</h3>
      <p className="hint">
        {t(
          'Anyone with the link can view this content. Private items and references from other boards stay hidden.',
          'По ссылке можно только просматривать. Личные объекты и ссылки с других досок останутся скрыты.',
        )}
      </p>
      {item.kind === 'board' && (
        <label className="row">
          <input
            type="checkbox"
            checked={nested}
            onChange={(event) => setNested(event.target.checked)}
          />
          {t('Include nested boards', 'Включить вложенные доски')}
        </label>
      )}
      <QueryPlaceholder query={links} count={1} />
      <Button
        disabled={busy || !data?.canCreate}
        aria-busy={create.isPending}
        onClick={() => create.mutate()}
      >
        <Link2 />
        {t('Create read-only link', 'Создать ссылку для просмотра')}
      </Button>
      {data && !data.canCreate && (
        <p className="hint">
          {t(
            'Public links require workspace access to this item and all its parent boards.',
            'Для публичной ссылки объект и все родительские доски должны быть открыты участникам пространства.',
          )}
        </p>
      )}
      {url && data?.canCreate && data.shares.length > 0 && (
        <>
          <CopyField value={url} />
          <a
            className="text-sm text-primary"
            href={url}
            target="_blank"
            rel="noreferrer"
          >
            {t('Preview as a visitor', 'Посмотреть как гость')}
          </a>
        </>
      )}
      {data?.shares.map((share) => (
        <div key={share.id} className="between">
          <div>
            <p>
              {share.nested
                ? t('With nested boards', 'С вложенными досками')
                : t('Direct link', 'Прямая ссылка')}
            </p>
            <small>{new Date(share.createdAt).toLocaleString()}</small>
          </div>
          <IconButton
            label={t('Revoke link', 'Отозвать ссылку')}
            disabled={busy}
            aria-busy={revoke.isPending && revoke.variables === share.id}
            onClick={() => revoke.mutate(share.id)}
          >
            <Trash2 />
          </IconButton>
        </div>
      ))}
    </section>
  )
}
