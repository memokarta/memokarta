import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { GetSessionResponse } from '@/gen/mind/v1/workspace_pb'
import { Button } from '@/components/ui/button'
import { Mark } from '@/components/kit'
import { PageShimmer } from '@/components/Shimmer'
import { FailurePage } from '@/app/FailurePage'
import { LanguageSwitch, useText } from '@/lib/locale'
import { report } from '@/lib/notice'
import { usePageTitle } from '@/lib/title'
import { Permissions } from './Permissions'

const url = '/auth/consent' + location.search

async function request() {
  const response = await fetch(url)

  if (!response.ok) throw response

  return (await response.json()) as {
    name: string
    redirect: string
    scopes: string[]
  }
}

export function Consent({ session }: { session: GetSessionResponse }) {
  const t = useText()
  const query = useQuery({
    queryKey: ['consent', url],
    queryFn: request,
    meta: { page: true },
    gcTime: 0,
  })
  const [selected, choose] = useState<string[]>(['knowledge:read'])
  const [busy, setBusy] = useState(false)
  const data = query.data

  usePageTitle(data ? `${t('Connect', 'Подключить')} ${data.name}` : undefined)

  async function submit(approve: boolean) {
    setBusy(true)

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ scopes: selected, approve }),
      })

      if (!response.ok) throw response

      const { redirect } = await response.json()
      location.replace(redirect)
    } catch (error) {
      setBusy(false)
      report(error)
    }
  }

  if (!data && query.error) {
    return <FailurePage error={query.error} retry={query.refetch} />
  }

  if (!data) return <PageShimmer />

  return (
    <main className="centered dots">
      <article className="stack w-[min(90vw,456px)] rounded-3xl border bg-background p-7 text-left shadow-md">
        <header className="between">
          <div className="row brand">
            <Mark />
            MemoKarta
          </div>
          <LanguageSwitch />
        </header>
        <h1 className="break-words">
          {t('Connect', 'Подключить')} {data.name}?
        </h1>
        <p className="hint">{session.user?.email}</p>
        <p className="hint break-all">
          {t('Access will be sent to', 'Получатель доступа')}{' '}
          <strong>{data.redirect}</strong>
        </p>
        <Permissions
          scopes={selected}
          choose={choose}
          available={data.scopes}
        />
        <p className="hint">
          {t(
            'Access follows your account across current and future workspaces you can edit, including private items you can see. Only connect a client you trust.',
            'Клиент получит доступ ко всем пространствам, где вы можете редактировать материалы сейчас или сможете в будущем. Он также увидит доступные вам личные материалы. Подключайте только доверенных клиентов.',
          )}
        </p>
        <div className="row">
          <Button
            className="flex-1"
            variant="outline"
            aria-busy={busy}
            disabled={busy}
            onClick={() => void submit(false)}
          >
            {t('Deny', 'Отклонить')}
          </Button>
          <Button
            className="flex-1"
            aria-busy={busy}
            disabled={busy}
            onClick={() => void submit(true)}
          >
            {t('Allow access', 'Разрешить доступ')}
          </Button>
        </div>
      </article>
    </main>
  )
}
