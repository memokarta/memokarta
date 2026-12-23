import { Code, ConnectError } from '@connectrpc/connect'
import { CircleAlert, CircleCheck, TriangleAlert, X } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { create } from 'zustand'
import { useText, type Translate } from './locale'
import { failureStatus } from './failure'

type Notice = {
  id: number
  tone: 'success' | 'warning' | 'error'
  text?: string
  error?: unknown
  retry?: () => void
}

const useNotices = create<{ notices: Notice[]; outlets: HTMLElement[] }>(
  () => ({
    notices: [],
    outlets: [],
  }),
)
let nextId = 0

function enqueue(notice: Omit<Notice, 'id'>) {
  const id = ++nextId

  useNotices.setState(({ notices }) => {
    const different = notices.filter((item) =>
      notice.text
        ? item.text !== notice.text
        : item.text ||
          failureStatus(item.error) !== failureStatus(notice.error),
    )

    return { notices: [...different.slice(-2), { ...notice, id }] }
  })

  return id
}

export function dismiss(id: number) {
  useNotices.setState(({ notices }) => ({
    notices: notices.filter((notice) => notice.id !== id),
  }))
}

export function notify(text: string) {
  enqueue({ tone: 'success', text })
}

export function warn(text: string) {
  return enqueue({ tone: 'warning', text })
}

export function report(error: unknown) {
  enqueue({ tone: 'error', error })
}

export function reportQuery(error: unknown, retry?: () => void) {
  return enqueue({ tone: 'error', error, retry })
}

export function describe(error: unknown, t: Translate) {
  if (error instanceof ConnectError && error.code === Code.Aborted) {
    return t(
      'This changed since you opened it. Reload and try again.',
      'Данные изменились. Обновите страницу и повторите попытку.',
    )
  }

  if (error instanceof ConnectError && error.code === Code.InvalidArgument) {
    if (error.rawMessage === 'Workspace storage limit reached') {
      return t(
        'Workspace storage quota reached. Ask an admin to increase the limit.',
        'Достигнут лимит хранилища пространства. Попросите администратора увеличить квоту.',
      )
    }

    if (error.rawMessage === 'Workspace member limit reached') {
      return t(
        'Workspace member limit reached. Ask an admin to increase the limit.',
        'Достигнут лимит участников пространства. Попросите администратора увеличить квоту.',
      )
    }

    if (error.rawMessage === 'Workspace item limit reached') {
      return t(
        'Workspace item limit reached. Ask an admin to increase the limit.',
        'Достигнут лимит карточек пространства. Попросите администратора увеличить квоту.',
      )
    }

    if (error.rawMessage === 'You cannot remove your own operator access') {
      return t(
        'You cannot remove your own operator access.',
        'Нельзя снять права оператора с собственного аккаунта.',
      )
    }

    if (error.rawMessage === 'At least one operator is required') {
      return t(
        'At least one operator must remain.',
        'В системе должен оставаться хотя бы один оператор.',
      )
    }
  }

  if (error instanceof Error && error.message === 'upload') {
    return t(
      'Upload failed. Choose a file up to 16 MB.',
      'Не удалось загрузить файл. Выберите файл до 16 МБ.',
    )
  }

  switch (failureStatus(error)) {
    case 400:
      return t(
        'Check the values and try again.',
        'Проверьте данные и повторите попытку.',
      )
    case 401:
      return t('Please sign in again.', 'Войдите снова.')
    case 403:
      return t(
        'You do not have permission for this action.',
        'Для этого действия нет доступа.',
      )
    case 404:
      return t('This item is unavailable.', 'Этот объект недоступен.')
    case 429:
      return t(
        'Too many requests. Try again in a moment.',
        'Слишком много запросов. Попробуйте чуть позже.',
      )
    case 503:
      return t(
        'MemoKarta is temporarily unavailable.',
        'Сервис MemoKarta временно недоступен.',
      )
    default:
      return t(
        'Could not complete the request. Please try again.',
        'Не удалось выполнить запрос. Попробуйте ещё раз.',
      )
  }
}

export function ActionSnackbar({
  message,
  children,
}: {
  message: string
  children: ReactNode
}) {
  return (
    <div className="snackbar" data-tone="warning" role="alert">
      <TriangleAlert size={18} />
      <span className="snackbar-text">{message}</span>
      <div className="row gap-1">{children}</div>
    </div>
  )
}

// Keep actions inside the active dialog's focus trap. A manual popover
// floats above scrolling panels without intercepting their Escape key.
function register(node: HTMLDivElement | null) {
  if (!node) return

  useNotices.setState(({ outlets }) => ({ outlets: [...outlets, node] }))

  return () => {
    useNotices.setState(({ outlets }) => ({
      outlets: outlets.filter((outlet) => outlet !== node),
    }))
  }
}

export function SnackbarOutlet() {
  return <div ref={register} className="contents" />
}

function show(node: HTMLDivElement | null) {
  node?.showPopover?.()
}

function Snackbar({ notice }: { notice: Notice }) {
  const { id, tone, retry } = notice
  const t = useText()
  const [paused, pause] = useState(false)
  const Icon =
    tone === 'success'
      ? CircleCheck
      : tone === 'error'
        ? CircleAlert
        : TriangleAlert

  useEffect(() => {
    if (paused) return

    const timer = window.setTimeout(
      () => dismiss(id),
      tone === 'success' ? 3500 : 8500,
    )

    return () => window.clearTimeout(timer)
  }, [id, tone, paused])

  return (
    <div
      className="snackbar"
      data-tone={tone}
      role={tone === 'success' ? 'status' : 'alert'}
      onPointerEnter={() => pause(true)}
      onPointerLeave={() => pause(false)}
      onFocus={() => pause(true)}
      onBlur={() => pause(false)}
    >
      <Icon size={18} />
      <span className="snackbar-text">
        {notice.text ?? describe(notice.error, t)}
      </span>
      {retry && (
        <button
          type="button"
          onClick={() => {
            dismiss(id)
            retry()
          }}
        >
          {t('Retry', 'Повторить')}
        </button>
      )}
      <button
        type="button"
        aria-label={t('Dismiss', 'Скрыть')}
        onClick={() => dismiss(id)}
      >
        <X size={16} />
      </button>
    </div>
  )
}

export function Notices() {
  const { notices, outlets } = useNotices()
  const t = useText()

  useEffect(() => {
    function invalid(event: Event) {
      const field = event.target

      if (!(field instanceof HTMLInputElement)) return

      event.preventDefault()

      if (field.form?.querySelector(':invalid') !== field) return

      field.focus()

      const message = field.validity.valueMissing
        ? t('Fill in this field.', 'Заполните это поле.')
        : field.type === 'email'
          ? t('Enter a valid email address.', 'Введите корректный адрес почты.')
          : field.type === 'url'
            ? t('Enter a valid web link.', 'Введите корректную ссылку.')
            : t(
                'Check the value and try again.',
                'Проверьте значение и повторите попытку.',
              )
      const id = warn(message)

      field.addEventListener(
        'input',
        () => dismiss(id),
        { once: true },
      )
    }

    document.addEventListener(
      'invalid',
      invalid,
      true,
    )

    return () =>
      document.removeEventListener(
        'invalid',
        invalid,
        true,
      )
  }, [t])

  if (!notices.length) return null

  return createPortal(
    <div className="snackbars" ref={show} popover="manual">
      {notices.map((notice) => (
        <Snackbar key={notice.id} notice={notice} />
      ))}
    </div>,
    outlets.at(-1) ?? document.body,
  )
}
