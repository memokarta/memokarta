import { Code, ConnectError } from '@connectrpc/connect'
import { CircleAlert, CircleCheck, TriangleAlert, X } from 'lucide-react'
import { Toast } from 'radix-ui'
import { type ReactNode } from 'react'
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

const useNotices = create<{ notices: Notice[] }>(() => ({ notices: [] }))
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
        'MIND is temporarily unavailable.',
        'Сервис MIND временно недоступен.',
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

export function Notices() {
  const notices = useNotices((state) => state.notices)
  const t = useText()
  const label = t('Notifications', 'Уведомления')
  const retry = t('Retry', 'Повторить')

  return createPortal(
    <Toast.Provider label={label}>
      {notices.map((notice) => {
        const { id, tone } = notice
        const Icon =
          tone === 'success'
            ? CircleCheck
            : tone === 'error'
              ? CircleAlert
              : TriangleAlert

        return (
          <Toast.Root
            key={id}
            className="snackbar"
            data-tone={tone}
            type={tone === 'success' ? 'background' : 'foreground'}
            duration={tone === 'success' ? 3500 : 8500}
            onOpenChange={(open) => {
              if (!open) dismiss(id)
            }}
          >
            <Icon size={18} />
            <Toast.Description className="snackbar-text">
              {notice.text ?? describe(notice.error, t)}
            </Toast.Description>
            {notice.retry && (
              <Toast.Action altText={retry} onClick={notice.retry}>
                {retry}
              </Toast.Action>
            )}
            <Toast.Close aria-label={t('Dismiss', 'Скрыть')}>
              <X size={16} />
            </Toast.Close>
          </Toast.Root>
        )
      })}
      <Toast.Viewport className="snackbars" label={label + ' ({hotkey})'} />
    </Toast.Provider>,
    document.body,
  )
}
