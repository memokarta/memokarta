import type { FullConfig } from '@playwright/test'

export default async function globalSetup(config: FullConfig) {
  const origin = config.projects[0]?.use.baseURL

  if (!origin) return

  // Pre-create the shared local operator account once so parallel workers
  // never race on first-time user provisioning.
  const response = await fetch(origin + '/auth/local', {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      origin,
    },
    body: new URLSearchParams({
      email: 'dev@mind.local',
      name: 'Alex',
    }),
    redirect: 'manual',
  })

  if (response.status < 200 || response.status >= 400) {
    throw new Error(
      `Failed to seed local operator account (${response.status})`,
    )
  }
}
