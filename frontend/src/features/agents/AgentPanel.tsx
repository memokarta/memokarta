import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Bot, Camera, ChevronDown, Clock, Plus, Trash2, X } from 'lucide-react'
import type { Agent, Rule, Work } from '@/gen/mind/v1/agent_pb'
import type { Board } from '@/gen/mind/v1/board_pb'
import { CopyField, IconButton, Panel } from '@/components/kit'
import { Button } from '@/components/ui/button'
import { agentApi, uploadFile } from '@/lib/api'
import { useText } from '@/lib/locale'
import { notify, report } from '@/lib/notice'
import { title, kinds, kindName } from '../board/model'
import { Permissions, scopeNames } from './Permissions'
import { selectionPreview } from './capture'

export type Focus = { places: string[]; excerpt?: string }

type Props = {
  board: Board
  focus: Focus
  close: () => void
  origin: string
}

type Tab = 'request' | 'activity' | 'rules' | 'agents'

function Connections({
  agents,
  workspaceId,
  origin,
  reload,
}: {
  agents: Agent[]
  workspaceId: string
  origin: string
  reload: () => void
}) {
  const t = useText()
  const [name, setName] = useState('')
  const [scopes, choose] = useState(['knowledge:read'])
  const [token, setToken] = useState('')
  const [saving, setSaving] = useState(false)
  const labels = scopeNames(t)

  async function connect() {
    setSaving(true)

    try {
      const response = await agentApi.connectAgent({
        name,
        scopes,
        workspaceId,
      })
      setToken(response.token)
      setName('')
      reload()
    } catch (error) {
      report(error)
    } finally {
      setSaving(false)
    }
  }

  function revoke(agent: Agent) {
    if (
      !confirm(
        t(
          'Disconnect this agent? Its rules will stop and unfinished requests will be cancelled. Completed results will stay here.',
          'Отключить агента? Его правила остановятся, а незавершённые запросы отменятся. Готовые результаты сохранятся.',
        ),
      )
    )
      return

    void agentApi
      .revokeAgent({ id: agent.id })
      .then(() => {
        setToken('')
        reload()
      })
      .catch(report)
  }

  return (
    <section className="stack">
      <h3>{t('Connect via MCP', 'Подключение по MCP')}</h3>
      <p className="hint">
        {t(
          'Add this address to an MCP client and authorize it in your browser.',
          'Укажите этот адрес в клиенте MCP и подтвердите доступ в браузере.',
        )}
      </p>
      <CopyField value={origin + '/mcp'} />
      <details className="rounded-xl border p-3">
        <summary className="between font-medium">
          {t('Create a manual access token', 'Создать токен вручную')}
          <ChevronDown size={16} />
        </summary>
        <form
          className="stack mt-4"
          onSubmit={(event) => {
            event.preventDefault()
            void connect()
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
              'This agent can read everything you can see in this workspace, including private boards. Tokens last 90 days.',
              'Агент сможет читать все доступные вам данные этого пространства, включая личные доски. Токен действует 90 дней.',
            )}
          </p>
          <Button type="submit" disabled={saving || !name.trim()}>
            <Plus />
            {t('Create token', 'Создать токен')}
          </Button>
          {token && (
            <>
              <p className="hint">
                {t(
                  'Save the token now. Use it as the Bearer token in your client.',
                  'Сохраните токен сейчас. Укажите его в клиенте как Bearer-токен.',
                )}
              </p>
              <CopyField value={token} />
            </>
          )}
        </form>
      </details>
      <hr className="rule" />
      <h3>{t('My connections', 'Мои подключения')}</h3>
      {agents.length === 0 && (
        <p className="hint">
          {t('No agents connected yet.', 'Агенты пока не подключены.')}
        </p>
      )}
      {agents.map((agent) => (
        <div key={agent.id} className="between">
          <div className="min-w-0">
            <p className="row font-semibold">
              <Bot size={17} />
              <span className="truncate">{agent.name}</span>
            </p>
            <small>
              {agent.scopes.map((scope) => labels[scope]).join(' · ')}
            </small>
          </div>
          <IconButton
            label={t('Disconnect', 'Отключить')}
            onClick={() => revoke(agent)}
          >
            <Trash2 />
          </IconButton>
        </div>
      ))}
    </section>
  )
}

function Activity({ jobs, reload }: { jobs: Work[]; reload: () => void }) {
  const t = useText()
  const labels: Record<string, string> = {
    pending: t('Pending', 'Ожидает'),
    claimed: t('In progress', 'В работе'),
    cancelled: t('Cancelled', 'Отменён'),
    resolved: t('Done', 'Выполнен'),
  }

  return (
    <div className="stack">
      {!jobs.length && (
        <p className="hint">
          {t(
            'No requests on this board yet.',
            'На этой доске пока нет запросов.',
          )}
        </p>
      )}
      {jobs.map((job) => (
        <article className="stack rounded-xl border p-4 gap-3" key={job.id}>
          <div className="between">
            <span className="row font-medium">
              <Clock size={15} />
              {labels[job.status]}
            </span>
            <small>{new Date(job.createdAt).toLocaleString()}</small>
          </div>
          {job.excerpt && (
            <blockquote className="hint pl-3 border-l-2 whitespace-pre-wrap">
              {job.excerpt}
            </blockquote>
          )}
          <p className="whitespace-pre-wrap break-words">{job.instruction}</p>
          {job.result && (
            <p className="whitespace-pre-wrap break-words bg-muted rounded-lg p-3">
              {job.result}
            </p>
          )}
          {['claimed', 'pending'].includes(job.status) && (
            <Button
              variant="outline"
              onClick={() =>
                void agentApi
                  .cancelWork({ id: job.id })
                  .then(reload)
                  .catch(report)
              }
            >
              {t('Cancel request', 'Отменить запрос')}
            </Button>
          )}
        </article>
      ))}
    </div>
  )
}

type FormProps = {
  board: Board
  agents: Agent[]
  focus: Focus
  rules: Rule[]
  tab: 'request' | 'rules'
  change: (tab: Tab) => void
  reload: () => void
}

function RequestForm({
  board,
  focus,
  agents,
  rules,
  tab,
  change,
  reload,
}: FormProps) {
  const t = useText()
  const boardId = board.board!.id
  const [agentId, assign] = useState('')
  const [text, setText] = useState('')
  const [kind, chooseKind] = useState('bookmark')
  const [source, setSource] = useState('workspace')
  const [groupId, chooseGroup] = useState('')
  const [preview, setPreview] = useState('')
  const [busy, setBusy] = useState(false)
  const automation = tab === 'rules'
  const targets = agents.filter((agent) =>
    agent.scopes.includes('requests:manage'),
  )
  const items = new Map(board.items.map((item) => [item.id, item]))
  const selected = board.placements.filter((place) =>
    focus.places.includes(place.id),
  )
  const groups = board.placements.filter((place) =>
    ['column', 'frame'].includes(items.get(place.itemId)?.kind ?? ''),
  )

  async function send() {
    setBusy(true)

    try {
      if (automation) {
        await agentApi.setRule({
          boardId,
          rule: {
            kind,
            agentId,
            instruction: text,
            groupId,
            triggerSource: source,
          },
        })
        setText('')
        notify(t('Rule added', 'Правило добавлено'))
      } else {
        let screenshotId = ''

        if (preview) {
          const blob = Uint8Array.from(atob(preview.split(',')[1]), (c) =>
            c.charCodeAt(0),
          )
          const file = new File([blob], 'selection.png', { type: 'image/png' })
          const asset = await uploadFile(board.workspaceId, file)
          screenshotId = asset.id
        }

        await agentApi.requestWork({
          boardId,
          agentId,
          instruction: text,
          placements: focus.places,
          excerpt: focus.excerpt,
          screenshotId,
        })
        change('activity')
      }

      reload()
    } catch (error) {
      report(error)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault()
          void send()
        }}
      >
        {automation ? (
          <>
            <label className="field">
              {t('When someone adds', 'При добавлении')}
              <select
                value={kind}
                onChange={(event) => chooseKind(event.target.value)}
              >
                <option value="">{t('Any item', 'Любой объект')}</option>
                {Object.keys(kinds).map((key) => (
                  <option key={key} value={key}>
                    {kindName(key, t)}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              {t('Destination', 'Куда')}
              <select
                value={groupId}
                onChange={(event) => chooseGroup(event.target.value)}
              >
                <option value="">{t('This board', 'На эту доску')}</option>
                {groups.map((place) => (
                  <option key={place.id} value={place.id}>
                    {title(items.get(place.itemId)!, t)}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              {t('Whose edits', 'Чьи изменения')}
              <select
                value={source}
                onChange={(event) => setSource(event.target.value)}
              >
                <option value="workspace">
                  {t('Everyone on this board', 'Все участники доски')}
                </option>
                <option value="mine">{t('Only mine', 'Только мои')}</option>
              </select>
            </label>
            <small>
              {t(
                'Agent edits never trigger rules.',
                'Действия агентов не запускают правила.',
              )}
            </small>
          </>
        ) : (
          <>
            <div className="row flex-wrap">
              {(selected.length
                ? selected.map((place) => items.get(place.itemId)!)
                : [board.board!]
              ).map((item, i) => (
                <span
                  className="bg-muted rounded-lg px-2 py-1 truncate text-sm"
                  key={i}
                >
                  {title(item, t)}
                </span>
              ))}
            </div>
            {focus.excerpt && (
              <blockquote className="hint border-l-2 pl-3 max-h-40 overflow-auto">
                {focus.excerpt}
              </blockquote>
            )}
            {selected.length > 0 &&
              (preview ? (
                <div className="relative">
                  <img
                    className="max-h-48 mx-auto rounded-lg"
                    src={preview}
                    alt={t('Selection preview', 'Выделенная область')}
                  />
                  <IconButton
                    className="absolute top-0 right-0 bg-background"
                    label={t('Remove image', 'Убрать снимок')}
                    onClick={() => setPreview('')}
                    type="button"
                  >
                    <X />
                  </IconButton>
                </div>
              ) : (
                <Button
                  variant="outline"
                  type="button"
                  onClick={() =>
                    void selectionPreview(focus.places)
                      .then(setPreview)
                      .catch(report)
                  }
                >
                  <Camera />
                  {t('Attach selection preview', 'Добавить снимок выделения')}
                </Button>
              ))}
          </>
        )}
        <label className="field">
          {t('Assigned agent', 'Исполнитель')}
          <select
            value={agentId}
            required={automation}
            onChange={(event) => assign(event.target.value)}
          >
            <option value="">
              {automation
                ? t('Select an agent', 'Выберите агента')
                : t(
                    'Any of my authorized agents',
                    'Любой мой агент с доступом',
                  )}
            </option>
            {targets.map((agent) => (
              <option value={agent.id} key={agent.id}>
                {agent.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          {t('Instruction', 'Инструкция')}
          <textarea
            value={text}
            onChange={(event) => setText(event.target.value)}
            rows={5}
            required
            placeholder={t(
              'Compare these sources and map their differences…',
              'Сравни эти источники и покажи отличия на схеме…',
            )}
          />
        </label>
        {!targets.length && (
          <p className="hint">
            {t(
              'Work stays pending until an agent with request access picks it up.',
              'Запрос будет ждать, пока его не заберёт агент с доступом к запросам.',
            )}{' '}
            <button
              type="button"
              className="text-primary"
              onClick={() => change('agents')}
            >
              {t('Connect agent', 'Подключить агента')}
            </button>
          </p>
        )}
        <Button
          type="submit"
          disabled={busy || !text.trim() || (automation && !agentId)}
        >
          {automation
            ? t('Create rule', 'Создать правило')
            : t('Queue request', 'Создать запрос')}
        </Button>
      </form>
      {automation &&
        rules.map((rule) => (
          <div className="between" key={rule.id}>
            <div>
              <small>
                {targets.find((agent) => agent.id === rule.agentId)?.name} ·{' '}
                {rule.kind
                  ? kindName(rule.kind, t)
                  : t('All types', 'Все типы')}{' '}
                ·{' '}
                {rule.triggerSource === 'mine'
                  ? t('My edits', 'Мои изменения')
                  : t('All members', 'Все участники')}
              </small>
              <p className="break-words">{rule.instruction}</p>
            </div>
            <IconButton
              label={t('Delete rule', 'Удалить правило')}
              onClick={() =>
                void agentApi
                  .setRule({ boardId, rule, remove: true })
                  .then(reload)
                  .catch(report)
              }
            >
              <Trash2 />
            </IconButton>
          </div>
        ))}
    </>
  )
}

export function AgentPanel({ board, focus, close, origin }: Props) {
  const t = useText()
  const [tab, change] = useState<Tab>('request')
  const boardId = board.board!.id
  const workspaceId = board.workspaceId
  const grants = useQuery({
    queryKey: ['agent', workspaceId],
    queryFn: () => agentApi.listAgents({ workspaceId }),
    staleTime: 0,
  })
  const work = useQuery({
    queryKey: ['work', boardId],
    queryFn: () => agentApi.listWork({ boardId }),
    staleTime: 0,
  })
  const tabs: Record<Tab, string> = {
    request: t('Request', 'Запрос'),
    activity: t('Activity', 'История'),
    rules: t('Rules', 'Правила'),
    agents: t('Agents', 'Агенты'),
  }

  function reload() {
    void grants.refetch()
    void work.refetch()
  }

  const agents = grants.data?.agents ?? []

  return (
    <Panel title={t('Agent workspace', 'Работа с агентами')} close={close}>
      <div className="row flex-wrap gap-1">
        {(Object.keys(tabs) as Tab[]).map((name) => (
          <Button
            key={name}
            size="sm"
            variant={tab === name ? 'secondary' : 'ghost'}
            onClick={() => change(name)}
          >
            {tabs[name]}
          </Button>
        ))}
      </div>
      {grants.error || work.error ? (
        <Button onClick={reload}>{t('Retry', 'Повторить')}</Button>
      ) : null}
      {tab === 'agents' && (
        <Connections
          agents={agents}
          workspaceId={workspaceId}
          origin={origin}
          reload={reload}
        />
      )}
      {tab === 'activity' && (
        <Activity jobs={work.data?.requests ?? []} reload={reload} />
      )}
      {(tab === 'request' || tab === 'rules') && (
        <RequestForm
          key={tab}
          board={board}
          focus={focus}
          agents={agents}
          rules={work.data?.rules ?? []}
          tab={tab}
          change={change}
          reload={reload}
        />
      )}
    </Panel>
  )
}
