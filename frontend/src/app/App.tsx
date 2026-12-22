import { lazy, Suspense } from 'react'
import { Navigate, Route, Routes, useParams } from 'react-router'
import { PageShimmer } from '@/components/Shimmer'
import { FailurePage, PageBoundary } from './FailurePage'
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
  import('@/features/mcp/Consent').then((module) => ({
    default: module.Consent,
  })),
)

function PrivatePage({ consent = false }: { consent?: boolean }) {
  const { id, invitation } = useParams()
  const { data, error, refetch } = useSession()

  if (!data && error) return <FailurePage error={error} retry={refetch} />
  if (!data) return <PageShimmer board={!!id} />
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

  if (!home) return <FailurePage status={500} retry={refetch} />
  if (!id) return <Navigate to={'/b/' + home} replace />

  return <BoardPage key={data.user.id + ':' + id} session={data} />
}

function SharedRoute() {
  const { id, token } = useParams()

  return <PublicPage key={token + ':' + id} />
}

export function App() {
  usePreferences()

  return (
    <PageBoundary>
      <Suspense
        fallback={
          <PageShimmer board={!location.pathname.startsWith('/connect/')} />
        }
      >
        <Routes>
          <Route path="/connect/authorize" element={<PrivatePage consent />} />
          <Route path="/" element={<PrivatePage />} />
          <Route path="/b/:id" element={<PrivatePage />} />
          <Route path="/invite/:invitation" element={<PrivatePage />} />
          <Route path="/share/:token/:id?" element={<SharedRoute />} />
          <Route path="*" element={<FailurePage status={404} />} />
        </Routes>
      </Suspense>
    </PageBoundary>
  )
}
