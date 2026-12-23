import { Component, type ReactNode } from 'react'
import {
  ArrowLeft,
  CloudOff,
  FileQuestion,
  Link2Off,
  LockKeyhole,
  RotateCcw,
  TriangleAlert,
} from 'lucide-react'
import { Mark } from '@/components/kit'
import { Button } from '@/components/ui/button'
import { canRetry, failureStatus } from '@/lib/failure'
import { LanguageSwitch, useText, type Translate } from '@/lib/locale'
import { usePageTitle } from '@/lib/title'
import { ThemeSwitch } from './ThemeSwitch'
import './failure.css'

type Props = {
  error?: unknown
  status?: number
  subject?: 'board' | 'share' | 'page'
  retry?: () => void
}

function details(status: number, subject: Props['subject'], t: Translate) {
  switch (status) {
    case 400:
    case 410:
      return {
        icon: Link2Off,
        title: t(
          'This link is no longer available.',
          'Ссылка больше недоступна.',
        ),
        hint: t(
          'Ask the person who sent it for a new link.',
          'Попросите новую ссылку у того, кто её отправил.',
        ),
      }
    case 401:
      return {
        icon: LockKeyhole,
        title: t('Sign in again', 'Войдите снова'),
        hint: t(
          'Your session has ended. Sign in to continue.',
          'Сеанс завершён. Войдите, чтобы продолжить.',
        ),
      }
    case 403:
      return {
        icon: LockKeyhole,
        title: t('Access denied', 'Доступ закрыт'),
        hint: t(
          'Check your account or ask the owner for access.',
          'Проверьте аккаунт или попросите доступ у владельца.',
        ),
      }
    case 404:
      return subject === 'board'
        ? {
            icon: FileQuestion,
            title: t('This item is unavailable.', 'Этот объект недоступен.'),
            hint: t(
              'The board may have been removed or its sharing settings changed.',
              'Возможно, доску удалили или изменили настройки доступа.',
            ),
          }
        : {
            icon: FileQuestion,
            title: t('Page not found', 'Страница не найдена'),
            hint: t(
              'Check the address or go back to your home board.',
              'Проверьте адрес или вернитесь на главную доску.',
            ),
          }
    case 429:
      return {
        icon: CloudOff,
        title: t('Too many requests', 'Слишком много запросов'),
        hint: t(
          'Wait a moment and try again.',
          'Подождите немного и повторите попытку.',
        ),
      }
    case 502:
    case 503:
    case 504:
      return {
        icon: CloudOff,
        title: t(
          'MemoKarta is temporarily unavailable',
          'Сервис MemoKarta временно недоступен',
        ),
        hint: t(
          'Check your connection or try again in a moment.',
          'Проверьте подключение к сети или попробуйте чуть позже.',
        ),
      }
    default:
      return {
        icon: TriangleAlert,
        title: t('Something went wrong', 'Что-то пошло не так'),
        hint: t(
          'We couldn’t open this page. Please try again.',
          'Не удалось открыть страницу. Попробуйте ещё раз.',
        ),
      }
  }
}

export function FailurePage({ error, status, subject, retry }: Props) {
  const t = useText()
  const code = status ?? failureStatus(error)
  const revoked = subject === 'share' && (code === 403 || code === 404)
  const { icon: Icon, title, hint } = details(
    revoked ? 410 : code,
    subject,
    t,
  )
  const retryable = !!retry && canRetry(error)

  usePageTitle(title)

  return (
    <main className="failure dots">
      <header className="between">
        <a href="/" className="brand row">
          <Mark />
          MemoKarta
        </a>
        <div className="row">
          <LanguageSwitch />
          <ThemeSwitch />
        </div>
      </header>
      <section>
        <div className="failure-symbol" aria-hidden>
          <Icon size={34} strokeWidth={1.7} />
        </div>
        <span className="failure-code">{code}</span>
        <h1>{title}</h1>
        <p>{hint}</p>
        <div className="row">
          {retryable && (
            <Button onClick={() => retry()}>
              <RotateCcw />
              {t('Retry', 'Повторить')}
            </Button>
          )}
          {(!retryable || location.pathname !== '/') && (
            <Button asChild variant={retryable ? 'outline' : 'default'}>
              <a href="/">
                <ArrowLeft />
                {code === 401
                  ? t('Sign in', 'Войти')
                  : t('Return home', 'На главную')}
              </a>
            </Button>
          )}
        </div>
      </section>
    </main>
  )
}

export class PageBoundary extends Component<{ children: ReactNode }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  render() {
    if (this.state.failed) {
      return <FailurePage status={500} retry={() => location.reload()} />
    }

    return this.props.children
  }
}
