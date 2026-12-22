import { useState } from 'react'
import { useNavigate } from 'react-router'
import { useMutation, useQuery } from '@tanstack/react-query'
import {
  Building2,
  Check,
  ChevronDown,
  Copy,
  LogOut,
  Plug,
  Plus,
  Settings2,
  Trash2,
  Users,
  UserRound,
  X,
} from 'lucide-react'
import type {
  GetSessionResponse,
  User,
  Workspace,
} from '@/gen/mind/v1/workspace_pb'
import { QueryPlaceholder } from '@/components/Shimmer'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Avatar,
  CopyField,
  IconButton,
  Mark,
  Modal,
  Panel,
} from '@/components/kit'
import { LanguageSwitch, useText, type Translate } from '@/lib/locale'
import { notify, report } from '@/lib/notice'
import { cache, refreshSession, workspaceApi } from '@/lib/api'
import { ThemeSwitch } from '@/app/ThemeSwitch'
import { Connections } from '../mcp/Connections'

type Account = {
  user: User
  workspace: Workspace
}

export function workspaceName(space: Workspace, t: Translate) {
  return space.personal ? t('Personal', 'Личное') : space.name
}

function roles(t: Translate) {
  return {
    owner: t('Owner', 'Владелец'),
    admin: t('Admin', 'Администратор'),
    editor: t('Editor', 'Редактор'),
    viewer: t('Viewer', 'Читатель'),
  }
}

function RoleSelect({
  value,
  assign,
  owner,
  disabled,
}: {
  disabled?: boolean
  value: string
  assign: (role: string) => void
  owner: boolean
}) {
  const t = useText()

  return (
    <select
      value={value}
      disabled={disabled}
      onChange={(event) => assign(event.target.value)}
      aria-label={t('Role', 'Роль')}
    >
      {Object.entries(roles(t))
        .filter(([role]) => role !== 'owner' && (owner || role !== 'admin'))
        .map(([role, label]) => (
          <option key={role} value={role}>
            {label}
          </option>
        ))}
    </select>
  )
}

function Members({ user, workspace, close }: Account & { close: () => void }) {
  const t = useText()
  const navigate = useNavigate()
  const workspaceId = workspace.id
  const [email, setEmail] = useState('')
  const [role, setRole] = useState('editor')
  const [link, setLink] = useState('')
  const [name, setName] = useState(workspace.name)
  const [pending, setPending] = useState('')
  const busy = !!pending
  const owner = workspace.role === 'owner'
  const admin = owner || workspace.role === 'admin'
  const members = useQuery({
    queryKey: ['members', workspaceId],
    queryFn: () => workspaceApi.getMembers({ workspaceId }),
    staleTime: 0,
  })

  async function rename() {
    const next = name.trim()

    function showName(previous: string, value: string) {
      cache.setQueryData<GetSessionResponse>(
        ['session'],
        (session) =>
          session && {
            ...session,
            workspaces: session.workspaces.map((space) =>
              space.id === workspaceId && space.name === previous
                ? { ...space, name: value }
                : space,
            ),
          },
      )
    }

    showName(workspace.name, next)

    try {
      await workspaceApi.manageOrganization({ workspaceId, name: next })
      setName(next)
    } catch (error) {
      showName(next, workspace.name)

      throw error
    }
  }

  async function act(key: string, run: () => Promise<unknown>) {
    setPending(key)

    try {
      await run()
      await Promise.all([members.refetch(), refreshSession()])
    } catch (failure) {
      report(failure)
    } finally {
      setPending('')
    }
  }

  async function invite() {
    const result = await workspaceApi.invite({ workspaceId, email, role })
    setLink(result.url)
    setEmail('')
  }

  function change(member: User, next: string) {
    if (
      !next &&
      !confirm(
        t(
          'Remove this member and revoke their MCP connections?',
          'Удалить участника и отозвать его подключения MCP?',
        ),
      )
    )
      return
    if (
      next === 'owner' &&
      !confirm(
        t(
          'Transfer ownership to this member?',
          'Передать владение этому участнику?',
        ),
      )
    )
      return

    void act(member.id, () =>
      workspaceApi.changeMember({ workspaceId, userId: member.id, role: next }),
    )
  }

  return (
    <Panel title={t('Organization', 'Организация')} close={close}>
      {admin && (
        <>
          <form
            className="row"
            onSubmit={(event) => {
              event.preventDefault()
              void act('rename', rename)
            }}
          >
            <input
              aria-label={t('Organization name', 'Название организации')}
              disabled={busy}
              required
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={120}
            />
            <Button
              disabled={busy || !name.trim() || name.trim() === workspace.name}
              aria-busy={pending === 'rename'}
              variant="outline"
            >
              {t('Rename', 'Переименовать')}
            </Button>
          </form>
          <hr className="rule" />
          <form
            className="stack"
            onSubmit={(event) => {
              event.preventDefault()
              void act('invite', invite)
            }}
          >
            <label className="field">
              {t('Invite by email', 'Приглашение по почте')}
              <input
                type="email"
                placeholder="name@example.com"
                disabled={busy}
                value={email}
                required
                onChange={(event) => setEmail(event.target.value)}
              />
            </label>
            <div className="row">
              <RoleSelect value={role} assign={setRole} owner={owner} />
              <Button
                type="submit"
                disabled={busy}
                aria-busy={pending === 'invite'}
              >
                <Copy />
                {t('Create link', 'Создать ссылку')}
              </Button>
            </div>
            <p className="hint">
              {t(
                'Send the link yourself. It works once for this email and expires in 7 days.',
                'Отправьте ссылку самостоятельно. Она действует 7 дней и подходит только для указанной почты.',
              )}
            </p>
            {link && <CopyField value={link} />}
          </form>
          {members.data?.invitations.map((invite) => (
            <div key={invite.id} className="between">
              <div className="min-w-0">
                <p className="truncate">{invite.email}</p>
                <small>
                  {t('Invited', 'Приглашение создано')} ·{' '}
                  {roles(t)[invite.role as keyof ReturnType<typeof roles>]}
                </small>
              </div>
              <IconButton
                label={t('Revoke invitation', 'Отозвать приглашение')}
                disabled={busy}
                aria-busy={pending === invite.id}
                onClick={() =>
                  void act(invite.id, async () => {
                    await workspaceApi.revokeInvite({
                      workspaceId,
                      id: invite.id,
                    })
                    setLink('')
                  })
                }
              >
                <X />
              </IconButton>
            </div>
          ))}
          <hr className="rule" />
        </>
      )}
      <h3>{t('Members', 'Участники')}</h3>
      <QueryPlaceholder query={members} />
      {members.data?.members.map((entry) => {
        const member = entry.user!
        const editable =
          entry.role !== 'owner' &&
          member.id !== user.id &&
          (owner || (admin && entry.role !== 'admin'))

        return (
          <div
            key={member.id}
            className="stack"
            aria-busy={pending === member.id}
          >
            <div className="row">
              <Avatar name={member.name} />
              <div className="flex-1 min-w-0">
                <p className="truncate">{member.name}</p>
                <small className="block truncate">{member.email}</small>
              </div>
              <small>
                {roles(t)[entry.role as keyof ReturnType<typeof roles>]}
              </small>
            </div>
            {editable && (
              <div className="row">
                <RoleSelect
                  disabled={busy}
                  value={entry.role}
                  assign={(value) => change(member, value)}
                  owner={owner}
                />
                {owner && (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    onClick={() => change(member, 'owner')}
                  >
                    {t('Transfer ownership', 'Передать права')}
                  </Button>
                )}
                <IconButton
                  label={t('Remove member', 'Удалить участника')}
                  disabled={busy}
                  onClick={() => change(member, '')}
                >
                  <Trash2 />
                </IconButton>
              </div>
            )}
          </div>
        )
      })}
      {owner && (
        <Button
          variant="ghost"
          className="mt-8 text-destructive"
          disabled={busy}
          onClick={() => {
            if (
              prompt(
                t(
                  'Type the organization name to permanently delete its contents.',
                  'Введите название организации, чтобы навсегда удалить её содержимое.',
                ),
              ) !== workspace.name
            )
              return

            void workspaceApi
              .manageOrganization({ workspaceId, delete: true })
              .then(async () => {
                await refreshSession()
                close()
                navigate('/')
              })
              .catch(report)
          }}
        >
          {t('Delete organization', 'Удалить организацию')}
        </Button>
      )}
    </Panel>
  )
}

export function WorkspaceMenu({
  user,
  workspace,
  spaces,
  origin,
}: Account & { spaces: Workspace[]; origin: string }) {
  const t = useText()
  const navigate = useNavigate()
  const [view, setView] = useState<'new' | 'members' | 'mcp'>()
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)

  async function create() {
    setBusy(true)

    try {
      const { workspace: created } = await workspaceApi.createOrganization({
        name,
      })
      await refreshSession()
      setView(undefined)
      navigate('/b/' + created!.home)
    } catch (error) {
      report(error)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            className="workspace-trigger row"
            aria-label={t('Switch workspace', 'Выбрать пространство')}
          >
            <Mark />
            <span className="truncate">{workspaceName(workspace, t)}</span>
            <ChevronDown size={14} />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" sideOffset={12} className="w-64">
          <div className="px-3 py-2 hint">
            {t('Workspaces', 'Пространства')}
          </div>
          {spaces.map((space) => (
            <DropdownMenuItem
              key={space.id}
              onSelect={() => navigate('/b/' + space.home)}
            >
              {space.personal ? <UserRound /> : <Building2 />}
              <span className="truncate flex-1">{workspaceName(space, t)}</span>
              {workspace.id === space.id && <Check />}
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          {!workspace.personal && (
            <DropdownMenuItem onSelect={() => setView('members')}>
              <Users />
              {t('Manage members', 'Участники')}
            </DropdownMenuItem>
          )}
          {workspace.role !== 'viewer' && (
            <DropdownMenuItem onSelect={() => setView('mcp')}>
              <Plug />
              {t('MCP connections', 'Подключения MCP')}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={() => setView('new')}>
            <Plus />
            {t('New organization', 'Создать организацию')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {view === 'new' && (
        <Modal
          title={t('New organization', 'Новая организация')}
          close={() => setView(undefined)}
        >
          <form
            className="stack"
            onSubmit={(event) => {
              event.preventDefault()
              void create()
            }}
          >
            <label className="field">
              {t('Organization name', 'Название организации')}
              <input
                autoFocus
                required
                value={name}
                maxLength={120}
                onChange={(event) => setName(event.target.value)}
              />
            </label>
            <Button disabled={busy || !name.trim()} aria-busy={busy}>
              {t('Create organization', 'Создать организацию')}
            </Button>
          </form>
        </Modal>
      )}
      {view === 'mcp' && workspace.role !== 'viewer' && (
        <Connections
          key={workspace.id}
          workspaceId={workspace.id}
          workspaceName={workspaceName(workspace, t)}
          origin={origin}
          close={() => setView(undefined)}
        />
      )}
      {view === 'members' && (
        <Members
          user={user}
          workspace={workspace}
          close={() => setView(undefined)}
        />
      )}
    </>
  )
}

function Sessions({ user, close }: { user: User; close: () => void }) {
  const t = useText()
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
      <div className="row">
        <Avatar name={user.name} />
        <div>
          <p>{user.name}</p>
          <small>{user.email}</small>
        </div>
      </div>
      <div className="between">
        <span>{t('Language and theme', 'Язык и тема')}</span>
        <div className="row">
          <LanguageSwitch />
          <ThemeSwitch />
        </div>
      </div>
      <hr className="rule" />
      <h3>{t('Signed-in devices', 'Активные сеансы')}</h3>
      <QueryPlaceholder query={devices} />
      {devices.data?.sessions.map((session) => (
        <div className="stack" key={session.id}>
          <div className="between">
            <strong>{new Date(session.createdAt).toLocaleString()}</strong>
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
          <small className="break-all">{session.device}</small>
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
  const [open, setOpen] = useState(false)

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={t('Account', 'Аккаунт')}
          className="rounded-full"
        >
          <Avatar name={user.name} />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" sideOffset={12} className="w-60">
          <div className="px-3 py-2">
            <p className="font-semibold truncate">{user.name}</p>
            <small className="block truncate">{user.email}</small>
          </div>
          <div className="between pl-2">
            <LanguageSwitch />
            <ThemeSwitch />
          </div>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => setOpen(true)}>
            <Settings2 />
            {t('Account settings', 'Настройки аккаунта')}
          </DropdownMenuItem>
          <form action="/auth/logout" method="post">
            <DropdownMenuItem asChild>
              <button type="submit" className="w-full">
                <LogOut />
                {t('Sign out', 'Выйти')}
              </button>
            </DropdownMenuItem>
          </form>
        </DropdownMenuContent>
      </DropdownMenu>
      {open && <Sessions user={user} close={() => setOpen(false)} />}
    </>
  )
}
