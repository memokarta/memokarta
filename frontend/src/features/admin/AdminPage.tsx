import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { useMutation, useQuery } from '@tanstack/react-query'
import {
  ArrowLeft,
  Building2,
  HardDrive,
  Layers,
  Search,
  Shield,
  ShieldCheck,
  ShieldOff,
  SlidersHorizontal,
  UserRound,
  Users,
} from 'lucide-react'
import type {
  AdminUser,
  GetOverviewResponse,
  WorkspaceSummary,
} from '@/gen/mind/v1/admin_pb'
import type { GetSessionResponse } from '@/gen/mind/v1/workspace_pb'
import { FailurePage } from '@/app/FailurePage'
import { Avatar, Mark, Modal } from '@/components/kit'
import { Shimmer } from '@/components/Shimmer'
import { Button } from '@/components/ui/button'
import { AccountMenu } from '@/features/account/AccountMenu'
import { adminApi, cache, refreshSession } from '@/lib/api'
import { useText, type Translate } from '@/lib/locale'
import { notify, report, warn } from '@/lib/notice'
import { usePageTitle } from '@/lib/title'
import './admin.css'

const MIB = 1024 * 1024
const GIB = 1024 * MIB

type Section = 'workspaces' | 'users'
type Filter = 'all' | 'organizations' | 'personal'
type StorageUnit = 'MB' | 'GB'

function formatBytes(value: bigint | number, t: Translate) {
  const bytes = Number(value)

  if (bytes >= GIB) {
    const gb = bytes / GIB

    return `${gb >= 10 || Number.isInteger(gb) ? gb.toFixed(0) : gb.toFixed(1)} ${t('GB', 'ГБ')}`
  }

  if (bytes >= MIB) {
    const mb = bytes / MIB

    return `${mb >= 10 || Number.isInteger(mb) ? mb.toFixed(0) : mb.toFixed(1)} ${t('MB', 'МБ')}`
  }

  if (bytes >= 1024) {
    return `${(bytes / 1024).toFixed(0)} ${t('KB', 'КБ')}`
  }

  return `${bytes} ${t('B', 'Б')}`
}

function meterLevel(ratio: number) {
  if (ratio >= 0.95) return 'full'
  if (ratio >= 0.8) return 'warn'

  return 'normal'
}

function UsageMeter({
  usedLabel,
  limitLabel,
  ratio,
}: {
  usedLabel: string
  limitLabel: string
  ratio?: number
}) {
  const clamped = ratio === undefined ? undefined : Math.min(1, Math.max(0, ratio))

  return (
    <div className="admin-meter">
      <div className="admin-meter-text">
        <strong>{usedLabel}</strong>
        <small>{limitLabel}</small>
      </div>
      {clamped !== undefined && (
        <div className="admin-meter-track" aria-hidden>
          <div
            className="admin-meter-fill"
            data-level={meterLevel(clamped)}
            style={{ width: `${Math.round(clamped * 100)}%` }}
          />
        </div>
      )}
    </div>
  )
}

function initialStorageField(bytes?: bigint): { value: string; unit: StorageUnit } {
  if (bytes === undefined) return { value: '', unit: 'GB' }

  const num = Number(bytes)

  if (num >= GIB && num % GIB === 0) {
    return { value: String(num / GIB), unit: 'GB' }
  }

  return {
    value: String(Math.round((num / MIB) * 100) / 100),
    unit: 'MB',
  }
}

function QuotaModal({
  workspace,
  defaultStorageBytes,
  close,
}: {
  workspace: WorkspaceSummary
  defaultStorageBytes: bigint
  close: () => void
}) {
  const t = useText()
  const initial = initialStorageField(workspace.quotas?.storageBytes)
  const [storageValue, setStorageValue] = useState(initial.value)
  const [storageUnit, setStorageUnit] = useState<StorageUnit>(initial.unit)
  const [memberLimit, setMemberLimit] = useState(
    workspace.quotas?.memberLimit !== undefined
      ? String(workspace.quotas.memberLimit)
      : '',
  )
  const [itemLimit, setItemLimit] = useState(
    workspace.quotas?.itemLimit !== undefined
      ? String(workspace.quotas.itemLimit)
      : '',
  )

  const save = useMutation({
    mutationFn: (payload: {
      storageBytes?: bigint
      memberLimit?: number
      itemLimit?: number
    }) =>
      adminApi.setWorkspaceQuotas({
        workspaceId: workspace.id,
        quotas: payload,
      }),
    onMutate(payload) {
      const previous = cache.getQueryData<GetOverviewResponse>([
        'admin',
        'overview',
      ])

      if (previous) {
        cache.setQueryData<GetOverviewResponse>(['admin', 'overview'], {
          ...previous,
          workspaces: previous.workspaces.map((entry) =>
            entry.id === workspace.id
              ? {
                  ...entry,
                  quotas: {
                    ...entry.quotas!,
                    storageBytes: payload.storageBytes,
                    memberLimit: payload.memberLimit,
                    itemLimit: payload.itemLimit,
                  },
                }
              : entry,
          ),
        })
      }

      return { previous }
    },
    onSuccess(response) {
      const updated = response.workspace

      if (updated) {
        cache.setQueryData<GetOverviewResponse>(
          ['admin', 'overview'],
          (previous) =>
            previous && {
              ...previous,
              workspaces: previous.workspaces.map((entry) =>
                entry.id === updated.id ? updated : entry,
              ),
            },
        )
      }

      notify(t('Quotas updated', 'Квоты обновлены'))
      close()
    },
    onError(error, _, context) {
      if (context?.previous) {
        cache.setQueryData(['admin', 'overview'], context.previous)
      }

      report(error)
    },
  })

  function parseOptionalPositiveInt(raw: string): number | undefined | null {
    const trimmed = raw.trim()

    if (!trimmed) return undefined

    const parsed = Number(trimmed)

    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 1_000_000) {
      return null
    }

    return parsed
  }

  function submit() {
    let storageBytes: bigint | undefined
    const trimmedStorage = storageValue.trim()

    if (trimmedStorage) {
      const num = Number(trimmedStorage)

      if (!Number.isFinite(num) || num < 0) {
        warn(
          t(
            'Enter a valid storage quota.',
            'Введите корректное значение хранилища.',
          ),
        )

        return
      }

      const multiplier = storageUnit === 'GB' ? GIB : MIB
      const bytes = Math.round(num * multiplier)

      if (!Number.isSafeInteger(bytes) || bytes < 0) {
        warn(
          t(
            'Enter a valid storage quota.',
            'Введите корректное значение хранилища.',
          ),
        )

        return
      }

      storageBytes = BigInt(bytes)
    }

    const parsedMembers = workspace.personal
      ? undefined
      : parseOptionalPositiveInt(memberLimit)

    if (parsedMembers === null) {
      warn(
        t(
          'Member limit must be a whole number of at least 1.',
          'Лимит участников должен быть целым числом от 1.',
        ),
      )

      return
    }

    const parsedItems = parseOptionalPositiveInt(itemLimit)

    if (parsedItems === null) {
      warn(
        t(
          'Item limit must be a whole number of at least 1.',
          'Лимит карточек должен быть целым числом от 1.',
        ),
      )

      return
    }

    save.mutate({
      storageBytes,
      memberLimit: parsedMembers,
      itemLimit: parsedItems,
    })
  }

  const storagePresets: { label: string; value: string; unit: StorageUnit }[] = [
    {
      label: `${t('Default', 'По умолчанию')} (${formatBytes(defaultStorageBytes, t)})`,
      value: '',
      unit: 'GB',
    },
    { label: `250 ${t('MB', 'МБ')}`, value: '250', unit: 'MB' },
    { label: `1 ${t('GB', 'ГБ')}`, value: '1', unit: 'GB' },
    { label: `5 ${t('GB', 'ГБ')}`, value: '5', unit: 'GB' },
    { label: `20 ${t('GB', 'ГБ')}`, value: '20', unit: 'GB' },
  ]

  const memberPresets = [
    { label: t('Unlimited', 'Без лимита'), value: '' },
    { label: '5', value: '5' },
    { label: '15', value: '15' },
    { label: '50', value: '50' },
  ]

  const itemPresets = [
    { label: t('Unlimited', 'Без лимита'), value: '' },
    { label: '500', value: '500' },
    { label: '2000', value: '2000' },
    { label: '10000', value: '10000' },
  ]

  return (
    <Modal
      title={
        workspace.personal
          ? `${t('Personal', 'Личное')} · ${workspace.ownerEmail}`
          : workspace.name
      }
      close={close}
    >
      <form
        className="stack gap-4"
        onSubmit={(event) => {
          event.preventDefault()
          submit()
        }}
      >
        <div className="field">
          <label htmlFor="quota-storage">
            {t('File storage quota', 'Квота хранилища файлов')}
          </label>
          <div className="quota-storage-row">
            <input
              id="quota-storage"
              type="number"
              min="0"
              step="any"
              placeholder={t('Default (1 GB)', 'По умолчанию (1 ГБ)')}
              value={storageValue}
              disabled={save.isPending}
              onChange={(event) => setStorageValue(event.target.value)}
            />
            <select
              aria-label={t('Storage unit', 'Единица измерения')}
              value={storageUnit}
              disabled={save.isPending}
              onChange={(event) =>
                setStorageUnit(event.target.value as StorageUnit)
              }
            >
              <option value="MB">{t('MB', 'МБ')}</option>
              <option value="GB">{t('GB', 'ГБ')}</option>
            </select>
          </div>
          <div className="quota-presets">
            {storagePresets.map((preset) => (
              <button
                key={preset.label}
                type="button"
                aria-pressed={
                  storageValue.trim() === preset.value &&
                  (preset.value === '' || storageUnit === preset.unit)
                }
                disabled={save.isPending}
                onClick={() => {
                  setStorageValue(preset.value)
                  setStorageUnit(preset.unit)
                }}
              >
                {preset.label}
              </button>
            ))}
          </div>
          <p className="hint">
            {t('Currently used:', 'Сейчас занято:')}{' '}
            {formatBytes(workspace.storageUsedBytes, t)}
          </p>
        </div>

        {!workspace.personal && (
          <div className="field">
            <label htmlFor="quota-members">
              {t('Member limit', 'Лимит участников')}
            </label>
            <input
              id="quota-members"
              type="number"
              min="1"
              step="1"
              placeholder={t('Unlimited', 'Без лимита')}
              value={memberLimit}
              disabled={save.isPending}
              onChange={(event) => setMemberLimit(event.target.value)}
            />
            <div className="quota-presets">
              {memberPresets.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  aria-pressed={memberLimit.trim() === preset.value}
                  disabled={save.isPending}
                  onClick={() => setMemberLimit(preset.value)}
                >
                  {preset.label}
                </button>
              ))}
            </div>
            <p className="hint">
              {t('Current members:', 'Сейчас участников:')}{' '}
              {workspace.memberCount}
            </p>
          </div>
        )}

        <div className="field">
          <label htmlFor="quota-items">
            {t('Item & card limit', 'Лимит карточек и объектов')}
          </label>
          <input
            id="quota-items"
            type="number"
            min="1"
            step="1"
            placeholder={t('Unlimited', 'Без лимита')}
            value={itemLimit}
            disabled={save.isPending}
            onChange={(event) => setItemLimit(event.target.value)}
          />
          <div className="quota-presets">
            {itemPresets.map((preset) => (
              <button
                key={preset.label}
                type="button"
                aria-pressed={itemLimit.trim() === preset.value}
                disabled={save.isPending}
                onClick={() => setItemLimit(preset.value)}
              >
                {preset.label}
              </button>
            ))}
          </div>
          <p className="hint">
            {t('Current items:', 'Сейчас объектов:')} {workspace.itemCount}
          </p>
        </div>

        <div className="row justify-end gap-2 pt-2">
          <Button
            type="button"
            variant="outline"
            disabled={save.isPending}
            onClick={close}
          >
            {t('Cancel', 'Отмена')}
          </Button>
          <Button
            type="submit"
            disabled={save.isPending}
            aria-busy={save.isPending}
          >
            {t('Save quotas', 'Сохранить квоты')}
          </Button>
        </div>
      </form>
    </Modal>
  )
}

function AdminShimmers() {
  return (
    <>
      <div className="admin-kpis" aria-busy="true">
        {Array.from({ length: 4 }, (_, index) => (
          <div key={index} className="admin-kpi">
            <Shimmer className="h-3 w-24" />
            <Shimmer className="h-7 w-16 mt-1" />
          </div>
        ))}
      </div>
      <div className="admin-card p-4 stack gap-4" aria-busy="true">
        {Array.from({ length: 5 }, (_, index) => (
          <div key={index} className="row gap-4">
            <Shimmer className="size-9 rounded-lg shrink-0" />
            <div className="stack flex-1 gap-2">
              <Shimmer className="h-3.5 w-44" />
              <Shimmer className="h-2.5 w-56" />
            </div>
            <Shimmer className="h-4 w-28" />
            <Shimmer className="h-4 w-20" />
            <Shimmer className="h-8 w-24 rounded-lg" />
          </div>
        ))}
      </div>
    </>
  )
}

export function AdminPage({ session }: { session: GetSessionResponse }) {
  const t = useText()
  const [section, setSection] = useState<Section>('workspaces')
  const [filter, setFilter] = useState<Filter>('organizations')
  const [queryText, setQueryText] = useState('')
  const [userSearch, setUserSearch] = useState('')
  const [editingId, setEditingId] = useState<string>()

  const overview = useQuery({
    queryKey: ['admin', 'overview'],
    meta: { page: true },
    queryFn: () => adminApi.getOverview({}),
    staleTime: 0,
  })

  const toggleOperator = useMutation({
    mutationFn: ({ userId, operator }: { userId: string; operator: boolean }) =>
      adminApi.setOperator({ userId, operator }),
    onMutate({ userId, operator }) {
      const previous = cache.getQueryData<GetOverviewResponse>([
        'admin',
        'overview',
      ])

      if (previous) {
        cache.setQueryData<GetOverviewResponse>(['admin', 'overview'], {
          ...previous,
          users: previous.users.map((entry) =>
            entry.id === userId ? { ...entry, operator } : entry,
          ),
        })
      }

      return { previous }
    },
    onSuccess(response) {
      const updated = response.user

      if (updated) {
        cache.setQueryData<GetOverviewResponse>(
          ['admin', 'overview'],
          (previous) =>
            previous && {
              ...previous,
              users: previous.users.map((entry) =>
                entry.id === updated.id ? updated : entry,
              ),
            },
        )
        notify(
          updated.operator
            ? t('Operator access granted', 'Права оператора выданы')
            : t('Operator access revoked', 'Права оператора сняты'),
        )
      }

      void refreshSession()
    },
    onError(error, _, context) {
      if (context?.previous) {
        cache.setQueryData(['admin', 'overview'], context.previous)
      }

      report(error)
    },
  })

  const data = overview.data
  const workspaces = useMemo(() => data?.workspaces ?? [], [data])
  const users = useMemo(() => data?.users ?? [], [data])
  const organizations = useMemo(
    () => workspaces.filter((space) => !space.personal),
    [workspaces],
  )
  const personal = useMemo(
    () => workspaces.filter((space) => space.personal),
    [workspaces],
  )

  const filtered = useMemo(() => {
    const term = queryText.trim().toLowerCase()
    const base =
      filter === 'organizations'
        ? organizations
        : filter === 'personal'
          ? personal
          : workspaces

    if (!term) return base

    return base.filter(
      (space) =>
        space.name.toLowerCase().includes(term) ||
        space.ownerName.toLowerCase().includes(term) ||
        space.ownerEmail.toLowerCase().includes(term),
    )
  }, [filter, organizations, personal, queryText, workspaces])

  const filteredUsers = useMemo(() => {
    const term = userSearch.trim().toLowerCase()

    if (!term) return users

    return users.filter(
      (entry: AdminUser) =>
        entry.name.toLowerCase().includes(term) ||
        entry.email.toLowerCase().includes(term),
    )
  }, [userSearch, users])

  const operatorCount = useMemo(
    () => users.filter((entry) => entry.operator).length,
    [users],
  )

  const totalStorage = useMemo(
    () =>
      workspaces.reduce(
        (sum, space) => sum + space.storageUsedBytes,
        BigInt(0),
      ),
    [workspaces],
  )
  const totalItems = useMemo(
    () => workspaces.reduce((sum, space) => sum + space.itemCount, 0),
    [workspaces],
  )
  const editing = workspaces.find((space) => space.id === editingId)
  const failed = !data && overview.error

  usePageTitle(
    failed ? undefined : t('Admin dashboard', 'Панель администратора'),
  )

  if (failed) {
    return <FailurePage error={overview.error} retry={overview.refetch} />
  }

  return (
    <main className="admin-page">
      <header className="admin-header">
        <div className="row gap-3">
          <Link to="/" className="brand row">
            <Mark />
            MemoKarta
          </Link>
          <span className="admin-badge">
            <Shield size={13} />
            {t('Admin', 'Админ')}
          </span>
        </div>
        <div className="row gap-2">
          <Button asChild variant="outline" size="sm">
            <Link to="/">
              <ArrowLeft />
              {t('Back to boards', 'К доскам')}
            </Link>
          </Button>
          <AccountMenu user={session.user!} operator={session.operator} />
        </div>
      </header>

      <div className="admin-shell">
        <div className="admin-heading">
          <h1>{t('Instance administration', 'Управление платформой')}</h1>
          <p>
            {t(
              'Manage workspace quotas and operator access across MemoKarta.',
              'Управляйте квотами пространств и правами операторов MemoKarta.',
            )}
          </p>
        </div>

        {!data ? (
          <AdminShimmers />
        ) : (
          <>
            <section className="admin-kpis" aria-label={t('Overview', 'Сводка')}>
              <div className="admin-kpi">
                <span className="admin-kpi-label">
                  <Building2 size={14} />
                  {t('Organizations', 'Организации')}
                </span>
                <span className="admin-kpi-value">{organizations.length}</span>
              </div>
              <div className="admin-kpi">
                <span className="admin-kpi-label">
                  <Users size={14} />
                  {t('Users', 'Пользователи')}
                </span>
                <span className="admin-kpi-value">{data.totalUsers}</span>
              </div>
              <div className="admin-kpi">
                <span className="admin-kpi-label">
                  <HardDrive size={14} />
                  {t('Storage used', 'Занято на диске')}
                </span>
                <span className="admin-kpi-value">
                  {formatBytes(totalStorage, t)}
                </span>
              </div>
              <div className="admin-kpi">
                <span className="admin-kpi-label">
                  <Layers size={14} />
                  {t('Total items', 'Всего объектов')}
                </span>
                <span className="admin-kpi-value">
                  {totalItems.toLocaleString(t('en', 'ru'))}
                </span>
              </div>
            </section>

            <nav
              className="admin-nav"
              role="tablist"
              aria-label={t('Admin sections', 'Разделы админки')}
            >
              <button
                type="button"
                role="tab"
                aria-selected={section === 'workspaces'}
                onClick={() => setSection('workspaces')}
              >
                <Building2 size={15} />
                {t('Workspaces & quotas', 'Пространства и квоты')}
                <small>{workspaces.length}</small>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={section === 'users'}
                onClick={() => setSection('users')}
              >
                <Shield size={15} />
                {t('Users & operators', 'Пользователи и операторы')}
                <small>{operatorCount}</small>
              </button>
            </nav>

            {section === 'workspaces' ? (
              <>
                <div className="admin-toolbar">
                  <div
                    className="admin-tabs"
                    role="tablist"
                    aria-label={t('Filter workspaces', 'Фильтр пространств')}
                  >
                    {(
                      [
                        [
                          'organizations',
                          t('Organizations', 'Организации'),
                          organizations.length,
                        ],
                        ['personal', t('Personal', 'Личные'), personal.length],
                        ['all', t('All', 'Все'), workspaces.length],
                      ] as const
                    ).map(([id, label, count]) => (
                      <button
                        key={id}
                        type="button"
                        role="tab"
                        aria-selected={filter === id}
                        onClick={() => setFilter(id)}
                      >
                        {label}
                        <small>{count}</small>
                      </button>
                    ))}
                  </div>

                  <div className="admin-search">
                    <Search size={15} />
                    <input
                      type="search"
                      aria-label={t('Search workspaces', 'Поиск пространств')}
                      placeholder={t(
                        'Search by name or owner…',
                        'Поиск по названию или владельцу…',
                      )}
                      value={queryText}
                      onChange={(event) => setQueryText(event.target.value)}
                    />
                  </div>
                </div>

                <div className="admin-card">
                  {filtered.length === 0 ? (
                    <div className="admin-empty">
                      {t(
                        'No workspaces match this filter.',
                        'Нет пространств по этому фильтру.',
                      )}
                    </div>
                  ) : (
                    <table className="admin-table">
                      <thead>
                        <tr>
                          <th>{t('Workspace', 'Пространство')}</th>
                          <th>{t('Storage', 'Хранилище')}</th>
                          <th>{t('Members', 'Участники')}</th>
                          <th>{t('Items', 'Объекты')}</th>
                          <th />
                        </tr>
                      </thead>
                      <tbody>
                        {filtered.map((space) => {
                          const storageLimit =
                            space.quotas?.storageBytes ??
                            data.defaultStorageQuotaBytes
                          const storageRatio =
                            storageLimit > BigInt(0)
                              ? Number(space.storageUsedBytes) /
                                Number(storageLimit)
                              : space.storageUsedBytes > BigInt(0)
                                ? 1
                                : 0
                          const memberLimit = space.quotas?.memberLimit
                          const itemLimit = space.quotas?.itemLimit

                          return (
                            <tr key={space.id}>
                              <td>
                                <div className="admin-space-cell">
                                  <span
                                    className="admin-space-icon"
                                    data-org={!space.personal}
                                    aria-hidden
                                  >
                                    {space.personal ? (
                                      <UserRound size={17} />
                                    ) : (
                                      <Building2 size={17} />
                                    )}
                                  </span>
                                  <div className="admin-space-meta">
                                    <div className="admin-space-name">
                                      <span className="truncate">
                                        {space.personal
                                          ? t('Personal', 'Личное')
                                          : space.name}
                                      </span>
                                      <span className="admin-space-kind">
                                        {space.personal
                                          ? t('Personal', 'Личное')
                                          : t('Org', 'Орг.')}
                                      </span>
                                    </div>
                                    <div className="admin-space-owner truncate">
                                      {space.ownerName
                                        ? `${space.ownerName} · ${space.ownerEmail}`
                                        : space.ownerEmail}
                                    </div>
                                  </div>
                                </div>
                              </td>
                              <td>
                                <UsageMeter
                                  usedLabel={formatBytes(
                                    space.storageUsedBytes,
                                    t,
                                  )}
                                  limitLabel={
                                    space.quotas?.storageBytes === undefined
                                      ? `/ ${formatBytes(storageLimit, t)} (${t('default', 'баз.')})`
                                      : `/ ${formatBytes(storageLimit, t)}`
                                  }
                                  ratio={storageRatio}
                                />
                              </td>
                              <td>
                                <UsageMeter
                                  usedLabel={String(space.memberCount)}
                                  limitLabel={
                                    space.personal
                                      ? t('Personal', 'Личное')
                                      : memberLimit !== undefined
                                        ? `/ ${memberLimit}`
                                        : t('Unlimited', 'Без лимита')
                                  }
                                  ratio={
                                    !space.personal && memberLimit !== undefined
                                      ? space.memberCount / memberLimit
                                      : undefined
                                  }
                                />
                              </td>
                              <td>
                                <UsageMeter
                                  usedLabel={space.itemCount.toLocaleString(
                                    t('en', 'ru'),
                                  )}
                                  limitLabel={
                                    itemLimit !== undefined
                                      ? `/ ${itemLimit.toLocaleString(t('en', 'ru'))}`
                                      : t('Unlimited', 'Без лимита')
                                  }
                                  ratio={
                                    itemLimit !== undefined
                                      ? space.itemCount / itemLimit
                                      : undefined
                                  }
                                />
                              </td>
                              <td className="text-right">
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() => setEditingId(space.id)}
                                >
                                  <SlidersHorizontal size={14} />
                                  {t('Quotas', 'Квоты')}
                                </Button>
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  )}
                </div>
              </>
            ) : (
              <>
                <div className="admin-toolbar">
                  <p className="hint">
                    {t(
                      'Operators can manage workspace quotas and grant operator access to other users.',
                      'Операторы могут настраивать квоты пространств и выдавать права оператора другим пользователям.',
                    )}
                  </p>
                  <div className="admin-search">
                    <Search size={15} />
                    <input
                      type="search"
                      aria-label={t('Search users', 'Поиск пользователей')}
                      placeholder={t(
                        'Search by name or email…',
                        'Поиск по имени или почте…',
                      )}
                      value={userSearch}
                      onChange={(event) => setUserSearch(event.target.value)}
                    />
                  </div>
                </div>

                <div className="admin-card">
                  {filteredUsers.length === 0 ? (
                    <div className="admin-empty">
                      {t('No matching users.', 'Пользователи не найдены.')}
                    </div>
                  ) : (
                    <table className="admin-table">
                      <thead>
                        <tr>
                          <th>{t('User', 'Пользователь')}</th>
                          <th>{t('Role', 'Роль')}</th>
                          <th>{t('Workspaces', 'Пространства')}</th>
                          <th />
                        </tr>
                      </thead>
                      <tbody>
                        {filteredUsers.map((entry) => {
                          const self = entry.id === session.user?.id
                          const busy =
                            toggleOperator.isPending &&
                            toggleOperator.variables?.userId === entry.id

                          return (
                            <tr key={entry.id}>
                              <td>
                                <div className="admin-space-cell">
                                  <Avatar name={entry.name} />
                                  <div className="admin-space-meta">
                                    <div className="admin-space-name">
                                      <span className="truncate">
                                        {entry.name}
                                      </span>
                                      {self && (
                                        <span className="admin-space-kind">
                                          {t('You', 'Вы')}
                                        </span>
                                      )}
                                    </div>
                                    <div className="admin-space-owner truncate">
                                      {entry.email}
                                    </div>
                                  </div>
                                </div>
                              </td>
                              <td>
                                <span
                                  className="admin-role-pill"
                                  data-operator={entry.operator}
                                >
                                  {entry.operator ? (
                                    <>
                                      <ShieldCheck size={12} />
                                      {t('Operator', 'Оператор')}
                                    </>
                                  ) : (
                                    t('Member', 'Пользователь')
                                  )}
                                </span>
                              </td>
                              <td>{entry.workspaceCount}</td>
                              <td className="text-right">
                                {entry.operator ? (
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    disabled={
                                      self ||
                                      operatorCount <= 1 ||
                                      toggleOperator.isPending
                                    }
                                    aria-busy={busy}
                                    onClick={() =>
                                      toggleOperator.mutate({
                                        userId: entry.id,
                                        operator: false,
                                      })
                                    }
                                  >
                                    <ShieldOff size={14} />
                                    {t('Revoke operator', 'Снять оператора')}
                                  </Button>
                                ) : (
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    disabled={toggleOperator.isPending}
                                    aria-busy={busy}
                                    onClick={() =>
                                      toggleOperator.mutate({
                                        userId: entry.id,
                                        operator: true,
                                      })
                                    }
                                  >
                                    <ShieldCheck size={14} />
                                    {t('Make operator', 'Сделать оператором')}
                                  </Button>
                                )}
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  )}
                </div>
              </>
            )}
          </>
        )}
      </div>

      {editing && data && (
        <QuotaModal
          key={editing.id}
          workspace={editing}
          defaultStorageBytes={data.defaultStorageQuotaBytes}
          close={() => setEditingId(undefined)}
        />
      )}
    </main>
  )
}
