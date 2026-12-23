import { useEffect, useState } from 'react'
import { ArrowRight, KeyRound, MailCheck, MousePointer2 } from 'lucide-react'
import { motion } from 'motion/react'
import type { GetSessionResponse } from '@/gen/mind/v1/workspace_pb'
import { Mark } from '@/components/kit'
import { Button } from '@/components/ui/button'
import { LanguageSwitch, useText } from '@/lib/locale'
import { dismiss, report, warn } from '@/lib/notice'
import { usePageTitle } from '@/lib/title'
import { workspaceApi } from '@/lib/api'
import { ThemeSwitch } from '@/app/ThemeSwitch'

function PaperScene() {
  const t = useText()

  return (
    <div className="paper-scene dots" aria-hidden>
      <div className="scene-stage">
        <svg
          className="scene-lines"
          viewBox="0 0 600 560"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.3"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M66 159C105 54 175 43 244 117m-3 -18 5 21 -20 -6M499 285c73 74 47 142 -26 145m15 -12 -18 12 16 11" />
          <path
            d="M120 405c-84 18-61 106 21 91 47-8 43-60 10-53-32 6-8 62 100 48"
            strokeDasharray="6 8"
          />
          <path
            d="m335 43 9 23 25 4-23 11-2 23-10-22-22-4 20-10Z"
            fill="#d2ed65"
            stroke="#262626"
          />
        </svg>
        <motion.div
          className="photo"
          initial={{ rotate: -17, y: 22 }}
          animate={{ rotate: -10, y: 0 }}
          transition={{ type: 'spring', damping: 17 }}
        >
          <svg viewBox="0 0 260 296" width="100%" role="presentation">
            <defs>
              <clipPath id="frame">
                <rect width="260" height="296" rx="8" />
              </clipPath>
            </defs>
            <g clipPath="url(#frame)">
              <rect width="260" height="296" fill="#bcd9ff" />
              <circle cx="185" cy="72" r="44" fill="#fff794" />
              <path
                fill="#f3f5ff"
                d="M-20 142 52 60l43 49 18-13 64 72 102 19v110H-20Z"
              />
              <path
                fill="#7294fa"
                d="M-40 199 52 60l-18 83 21-20-10 42 46-23 21-44 10 54 98 105-122 110H-22Z"
              />
              <path
                fill="#304ff8"
                d="M-14 228Q16 160 125 162T285 112V330H-20Z"
              />
              <path fill="#c6e670" d="M-25 222q95-32 204 17l100 15v55H-26Z" />
              <path fill="#28563b" d="M-24 296Q73 274 140 237T276 179V309Z" />
              <path
                d="M14 237q63-28 108 7t86 20"
                fill="none"
                strokeWidth="5"
                stroke="#fffce1"
              />
              <g fill="#172c20">
                <path d="m195 233 16-54 15 54Z M180 247l9-35 10 35ZM228 226l9-41 13 41Z" />
              </g>
            </g>
          </svg>
        </motion.div>
        <motion.div
          className="idea"
          initial={{ rotate: 16, x: 35 }}
          animate={{ rotate: 9, x: 0 }}
          transition={{ type: 'spring', damping: 16 }}
        >
          <svg viewBox="0 0 220 170" fill="none" stroke="#222" strokeWidth="2">
            <path d="M53 88h28q14 0 14-14V46q0-12 15-12h34M94 78v46q0 11 14 11h29" />
            <rect x="14" y="67" width="67" height="43" rx="10" fill="#ffffff" />
            <rect
              x="127"
              y="14"
              width="79"
              height="38"
              rx="19"
              fill="#ff806e"
            />
            <rect
              x="127"
              y="113"
              width="79"
              height="43"
              rx="10"
              fill="#b7d5ff"
            />
            <path
              d="m157 33 7 6 13-13M148 130h27m-27 8h35M32 85h33M32 93h21"
              strokeWidth="3"
              strokeLinecap="round"
            />
          </svg>
        </motion.div>
        <motion.div
          className="sticker"
          initial={{ scale: 0 }}
          animate={{ scale: 1, rotate: -14 }}
          transition={{ delay: 0.18, type: 'spring' }}
        >
          <svg viewBox="0 0 134 134">
            <path
              fill="#ff725e"
              stroke="white"
              strokeWidth="4"
              strokeLinejoin="round"
              d="M67 3 81 27 105 13 106 42 132 45 113 68 130 90 104 94 102 122 78 109 64 132 52 107 27 122 27 94 3 89 21 67 5 45 29 42 29 13 54 27Z"
            />
            <path
              fill="none"
              stroke="#242424"
              strokeWidth="4"
              strokeLinecap="round"
              d="M47 75q18 33 40 0"
            />
            <g fill="#242424">
              <ellipse cx="56" cy="57" rx="4" ry="9" />
              <ellipse cx="79" cy="57" rx="4" ry="9" />
            </g>
          </svg>
        </motion.div>
        <div className="scene-cursor">
          <MousePointer2 fill="#2d51fc" color="white" />
          <span>{t('You', 'Вы')}</span>
        </div>
      </div>
    </div>
  )
}

function GoogleMark() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden width={20} height={20}>
      <path
        fill="#4285F4"
        d="M22.6 12.2c0-.7-.06-1.42-.19-2.1H12v4.04h5.94a5.09 5.09 0 0 1-2.2 3.34v2.76h3.56c2.09-1.92 3.3-4.77 3.3-8.04Z"
      />
      <path
        fill="#34A853"
        d="M12 23c2.97 0 5.46-.98 7.3-2.76l-3.56-2.76c-.98.66-2.24 1.04-3.74 1.04a6.57 6.57 0 0 1-6.19-4.54H2.14v2.85A11 11 0 0 0 12 23Z"
      />
      <path
        fill="#FBBC05"
        d="M5.81 13.98a6.61 6.61 0 0 1 0-3.96V7.17H2.14a11 11 0 0 0 0 9.66Z"
      />
      <path
        fill="#EA4335"
        d="M12 5.48a6.06 6.06 0 0 1 4.26 1.67l3.17-3.17A10.7 10.7 0 0 0 12 1a11 11 0 0 0-9.86 6.17l3.67 2.85A6.57 6.57 0 0 1 12 5.48Z"
      />
    </svg>
  )
}

type Props = {
  session: GetSessionResponse
  invitation?: string
  returnTo?: string
}

export function SignIn({ session, invitation = '', returnTo = '' }: Props) {
  const t = useText()
  const [pending, setPending] = useState(false)
  const params = new URLSearchParams({ invitation, return_to: returnTo })
  const reason = new URLSearchParams(location.search).get('auth_error')
  const invited = Boolean(invitation && session.user)

  async function accept() {
    setPending(true)

    try {
      const { workspace } = await workspaceApi.acceptInvite({
        token: invitation,
      })
      location.replace('/b/' + workspace!.home)
    } catch (failure) {
      report(failure)
      setPending(false)
    }
  }

  const messages: Record<string, string> = {
    invite_required: t(
      'Use an invitation link to join MemoKarta.',
      'Для регистрации нужна ссылка-приглашение.',
    ),
    invalid_invite: t(
      'This invitation expired or belongs to another email.',
      'Приглашение просрочено или выдано для другого адреса.',
    ),
    linked: t(
      'Use your original sign-in method.',
      'Войдите тем же способом, что и при регистрации.',
    ),
    cancelled: t('Sign-in cancelled.', 'Вход отменён.'),
    expired: t(
      'This sign-in attempt expired. Please sign in again.',
      'Время входа истекло. Попробуйте войти снова.',
    ),
    unverified: t(
      'Google could not verify this account. Try another Google account.',
      'Не удалось подтвердить аккаунт Google. Выберите другой аккаунт.',
    ),
  }

  const warning =
    reason &&
    (Object.hasOwn(messages, reason)
      ? messages[reason]
      : t(
          'Sign-in failed. Please try again.',
          'Не удалось войти. Попробуйте снова.',
        ))

  usePageTitle(
    invitation
      ? t('Join a workspace', 'Присоединиться к команде')
      : t('Sign in', 'Вход'),
  )

  useEffect(() => {
    if (!warning) return

    const id = warn(warning)

    return () => dismiss(id)
  }, [warning])

  return (
    <main className="signin">
      <section className="signin-panel">
        <header className="between">
          <div className="brand row">
            <Mark />
            MemoKarta
          </div>
          <div className="row">
            <LanguageSwitch />
            <ThemeSwitch />
          </div>
        </header>
        <div className="signin-inner stack">
          <div>
            {invitation && (
              <MailCheck size={36} className="mb-5 text-primary" />
            )}
            <h1>
              {invitation
                ? t('Join a workspace', 'Присоединиться к команде')
                : t('Sign in to MemoKarta', 'Войти в MemoKarta')}
            </h1>
            <p className="mt-3 text-muted-foreground">
              {invitation
                ? (session.user?.email ??
                  t(
                    'Use the email your invitation was sent to.',
                    'Войдите с почтой, указанной в приглашении.',
                  ))
                : t(
                    'Your boards, notes and ideas in one place.',
                    'Ваши доски, заметки и идеи в одном месте.',
                  )}
            </p>
          </div>
          {invited ? (
            <>
              <Button
                size="lg"
                disabled={pending}
                aria-busy={pending}
                onClick={accept}
              >
                {t('Accept invitation', 'Принять приглашение')}
              </Button>
              <form action="/auth/logout" method="post">
                <Button className="w-full" variant="outline">
                  {t('Sign out', 'Выйти')}
                </Button>
              </form>
            </>
          ) : (
            <>
              {session.googleLogin && (
                <Button asChild size="lg" variant="outline">
                  <a href={'/auth/google?' + params}>
                    <GoogleMark />
                    {t('Continue with Google', 'Войти через Google')}
                  </a>
                </Button>
              )}
              {session.localLogin && (
                <form method="post" action="/auth/local" className="stack">
                  <input type="hidden" name="invitation" value={invitation} />
                  <input type="hidden" name="return_to" value={returnTo} />
                  <label className="field">
                    {t('Local account', 'Локальный аккаунт')}
                    <input
                      autoComplete="email"
                      name="email"
                      type="email"
                      defaultValue={invitation ? '' : 'dev@mind.local'}
                      required
                    />
                  </label>
                  <label className="field">
                    {t('Display name', 'Имя')}
                    <input
                      autoComplete="name"
                      name="name"
                      maxLength={120}
                      placeholder={t('Optional', 'Необязательно')}
                    />
                  </label>
                  <Button size="lg" type="submit">
                    {t('Continue locally', 'Войти локально')}
                    <ArrowRight />
                  </Button>
                </form>
              )}
            </>
          )}
          {!session.openRegistration && !invitation && (
            <div className="row hint">
              <KeyRound size={15} />
              {t(
                'New here? Ask a workspace admin for an invite.',
                'Для регистрации попросите приглашение у администратора.',
              )}
            </div>
          )}
        </div>
      </section>
      <PaperScene />
    </main>
  )
}
