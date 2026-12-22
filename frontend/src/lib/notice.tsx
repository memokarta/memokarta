import { Code, ConnectError } from '@connectrpc/connect'
import { useEffect } from 'react'
import { X } from 'lucide-react'
import { create } from 'zustand'
import { useText, type Translate } from './locale'

type Notice = { text?: string; error?: unknown; time: number }

const useNotice = create<Notice>(() => ({ time: 0 }))

export function notify(text: string) {
  useNotice.setState({ text, error: undefined, time: performance.now() })
}

export function report(error: unknown) {
  useNotice.setState({ text: undefined, error, time: performance.now() })
}

export function describe(error: unknown, t: Translate) {
  if (error instanceof ConnectError) {
    switch (error.code) {
      case Code.Unauthenticated:
        return t('Please sign in again.', 'Войдите снова.')
      case Code.PermissionDenied:
        return t(
          'You do not have permission for this action.',
          'Для этого действия нет доступа.',
        )
      case Code.NotFound:
        return t('This item is unavailable.', 'Этот объект недоступен.')
      case Code.Aborted:
        return t(
          'This changed since you opened it. Reload and try again.',
          'Данные изменились. Обновите страницу и повторите попытку.',
        )
      case Code.InvalidArgument:
        return t(
          'Check the values and try again.',
          'Проверьте данные и повторите попытку.',
        )
    }
  }

  if (error instanceof Error && error.message === 'upload') {
    return t(
      'Upload failed. Choose a file up to 16 MB.',
      'Не удалось загрузить файл. Выберите файл до 16 МБ.',
    )
  }

  return t(
    'Could not complete the request. Please try again.',
    'Не удалось выполнить запрос. Попробуйте ещё раз.',
  )
}

function clear() {
  useNotice.setState({ time: 0 })
}

export function Notices() {
  const notice = useNotice()
  const t = useText()

  useEffect(() => {
    if (!notice.time) return

    const timer = window.setTimeout(clear, 5500)

    return () => clearTimeout(timer)
  }, [notice.time])

  if (!notice.time) return null

  return (
    <div role="status" className="notice">
      {notice.text ?? describe(notice.error, t)}
      <button aria-label={t('Dismiss', 'Скрыть')} onClick={clear}>
        <X size={15} />
      </button>
    </div>
  )
}
