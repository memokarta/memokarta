import { createClient } from '@connectrpc/connect'
import { createConnectTransport } from '@connectrpc/connect-web'
import { QueryClient, useQuery } from '@tanstack/react-query'
import { AgentService } from '@/gen/mind/v1/agent_pb'
import { BoardService } from '@/gen/mind/v1/board_pb'
import { WorkspaceService } from '@/gen/mind/v1/workspace_pb'

const transport = createConnectTransport({ baseUrl: '/rpc' })

export const workspaceApi = createClient(WorkspaceService, transport)
export const boardApi = createClient(BoardService, transport)
export const agentApi = createClient(AgentService, transport)
export const cache = new QueryClient({
  defaultOptions: {
    queries: { retry: false, staleTime: 10_000 },
    mutations: { retry: false },
  },
})

export function useSession() {
  return useQuery({
    queryKey: ['session'],
    queryFn: () => workspaceApi.getSession({}),
    staleTime: 0,
    refetchOnWindowFocus: true,
  })
}

export function refreshSession() {
  return cache.invalidateQueries({ queryKey: ['session'] })
}

export function refreshBoard(id: string) {
  return cache.invalidateQueries({ queryKey: ['board', id] })
}

export function fileUrl(id: string, share?: string) {
  const path = '/files/' + encodeURIComponent(id) + '/content'

  return share ? path + '?share=' + encodeURIComponent(share) : path
}

export async function uploadFile(workspaceId: string, file: File) {
  const params = new URLSearchParams({ name: file.name })
  const response = await fetch('/files/' + workspaceId + '?' + params, {
    method: 'POST',
    body: file,
  })

  if (!response.ok) {
    throw new Error('upload')
  }

  return (await response.json()) as {
    id: string
    name: string
    type: string
    size: number
  }
}
