import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link2, Trash2 } from 'lucide-react'
import type { Item } from '@/gen/mind/v1/board_pb'
import { Button } from '@/components/ui/button'
import { CopyField, IconButton } from '@/components/kit'
import { boardApi, workspaceApi } from '@/lib/api'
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
  })

  async function save() {
    await boardApi.setVisibility({
      id: item.id,
      visibility,
      readers: visibility === 'restricted' ? readers : [],
    })
    notify(t('Access updated', 'Доступ изменён'))
    changed()
  }

  return (
    <section className="stack">
      <div className="between">
        <select
          aria-label={t('Who has access', 'У кого есть доступ')}
          value={visibility}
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
          onClick={() => void save().catch(report)}
        >
          {t('Apply', 'Применить')}
        </Button>
      </div>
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
  const [busy, setBusy] = useState(false)
  const { data, refetch } = useQuery({
    queryKey: ['links', item.id],
    queryFn: () => boardApi.listShares({ id: item.id }),
    staleTime: 0,
  })

  async function create() {
    setBusy(true)

    try {
      const share = await boardApi.createShare({ id: item.id, nested })
      setUrl(share.url)
      await refetch()
    } catch (error) {
      report(error)
    } finally {
      setBusy(false)
    }
  }

  async function revoke(shareId: string) {
    await boardApi.revokeShare({ shareId })
    setUrl('')
    await refetch()
  }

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
      <Button disabled={busy || !data?.canCreate} onClick={create}>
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
            onClick={() => void revoke(share.id).catch(report)}
          >
            <Trash2 />
          </IconButton>
        </div>
      ))}
    </section>
  )
}
