import { lazy, Suspense } from 'react'
import { Navigate, Route, Routes, useParams } from 'react-router'
import { Failure, Loading } from '@/components/kit'
import { SignIn } from '@/features/account/SignIn'
import { useSession } from '@/lib/api'
import { usePreferences } from './preferences'

const BoardPage = lazy(() =>
  import('./BoardPage').then((module) => ({ default: module.BoardPage })),
)
const PublicPage = lazy(() =>
  import('@/features/sharing/PublicPage').then((module) => ({
    default: module.PublicPage,
  })),
)

const Consent = lazy(() =>
  import('@/features/agents/Consent').then((module) => ({
    default: module.Consent,
  })),
)

function PrivatePage({ consent = false }: { consent?: boolean }) {
  const { id, invitation } = useParams()
  const { data, error } = useSession()

  if (error) return <Failure error={error} />
  if (!data) return <Loading />
  if (!data.user || invitation) {
    return (
      <SignIn
        session={data}
        invitation={invitation}
        returnTo={consent || id ? location.pathname + location.search : ''}
      />
    )
  }

  if (consent) return <Consent session={data} />

  const home = data.workspaces[0]?.home

  if (!home) return <Failure error={new Error('Missing personal board')} />
  if (!id) return <Navigate to={'/b/' + home} replace />

  return <BoardPage key={id} session={data} />
}

function SharedRoute() {
  const { id, token } = useParams()

  return <PublicPage key={token + ':' + id} />
}

export function App() {
  usePreferences()

  return (
    <Suspense fallback={<Loading />}>
      <Routes>
        <Route path="/connect/authorize" element={<PrivatePage consent />} />
        <Route path="/" element={<PrivatePage />} />
        <Route path="/b/:id" element={<PrivatePage />} />
        <Route path="/invite/:invitation" element={<PrivatePage />} />
        <Route path="/share/:token/:id?" element={<SharedRoute />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  )
}
