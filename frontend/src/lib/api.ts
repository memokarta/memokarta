import { createClient } from '@connectrpc/connect'
import { createConnectTransport } from '@connectrpc/connect-web'
import { QueryCache, QueryClient, useQuery } from '@tanstack/react-query'
import { AdminService } from '@/gen/mind/v1/admin_pb'
import { McpService } from '@/gen/mind/v1/mcp_pb'
import {
  BoardService,
  type Board,
  type GetItemResponse,
  type Item,
} from '@/gen/mind/v1/board_pb'
import {
  WorkspaceService,
  type GetSessionResponse,
} from '@/gen/mind/v1/workspace_pb'
import { canRetry } from './failure'
import { dismiss, reportQuery } from './notice'

const transport = createConnectTransport({ baseUrl: '/rpc' })

export const workspaceApi = createClient(WorkspaceService, transport)
export const boardApi = createClient(BoardService, transport)
export const mcpApi = createClient(McpService, transport)
export const adminApi = createClient(AdminService, transport)
const failures = new WeakMap<object, number>()

function clearFailure(query: object) {
  const id = failures.get(query)

  if (!id) return

  dismiss(id)
  failures.delete(query)
}

export const cache = new QueryClient({
  queryCache: new QueryCache({
    onError(error, query) {
      const recoverable = canRetry(error)

      // TanStack retains data after a failed refetch, even for revoked access.
      if (!recoverable && query.state.data !== undefined) {
        query.setState({ data: undefined, dataUpdatedAt: 0 })
      }

      if (!query.getObserversCount()) return
      if (query.meta?.page && query.state.data === undefined) return

      const retry = () => {
        void cache.refetchQueries({
          queryKey: query.queryKey,
          exact: true,
          type: 'active',
        })
      }
      const id = reportQuery(error, recoverable ? retry : undefined)

      failures.set(query, id)
    },
    onSuccess(_, query) {
      clearFailure(query)
    },
  }),
  defaultOptions: {
    queries: { retry: false, staleTime: 10_000, networkMode: 'always' },
    mutations: { retry: false, networkMode: 'always' },
  },
})

// A retry belongs to the view that requested the data. Once that view is
// gone, stale warnings must not follow the user to another card or account.
cache.getQueryCache().subscribe(({ type, query }) => {
  if (
    type === 'removed' ||
    (type === 'observerRemoved' && !query.getObserversCount())
  ) {
    clearFailure(query)
  }
})

export function useSession() {
  return useQuery({
    queryKey: ['session'],
    meta: { page: true },
    queryFn: async () => {
      const current = cache.getQueryData<GetSessionResponse>(['session'])
      const next = await workspaceApi.getSession({})

      if (current?.user && current.user.id !== next.user?.id) {
        cache.removeQueries({
          predicate: (query) => query.queryKey[0] !== 'session',
        })
      }

      return next
    },
    staleTime: 0,
    refetchOnWindowFocus: true,
  })
}

export function refreshSession() {
  return cache.invalidateQueries({ queryKey: ['session'] })
}

export function rememberItem(item: Item, boardId: string) {
  function replace(current: Item) {
    if (current.id !== item.id || current.version > item.version) return current

    return current.collection && !item.collection
      ? { ...item, collection: current.collection }
      : item
  }

  cache.setQueryData<GetItemResponse>(['item', item.id], (previous) =>
    previous?.item && previous.item.epoch === item.epoch
      ? { ...previous, item: replace(previous.item) }
      : previous,
  )
  cache.setQueryData<Board>(
    ['board', boardId],
    (previous) =>
      previous && {
        ...previous,
        board: replace(previous.board!),
        items: previous.items.map(replace),
      },
  )
}

const pendingRefresh = new Map<string, number>()

// A local write and its live notification describe the same change.
export function scheduleBoardRefresh(id: string) {
  if (pendingRefresh.has(id)) return

  const timer = window.setTimeout(() => void refreshBoard(id), 160)

  pendingRefresh.set(id, timer)
}

export function cancelBoardRefresh(id: string) {
  window.clearTimeout(pendingRefresh.get(id))
  pendingRefresh.delete(id)
}

export function refreshBoard(id: string) {
  cancelBoardRefresh(id)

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

  if (response.status === 413) throw new Error('upload')
  if (!response.ok) throw response

  return (await response.json()) as {
    id: string
    name: string
    type: string
    size: number
  }
}

export async function renderBoardPng(
  boardId: string,
  options: {
    placements: string[]
    tabSelections?: Record<string, string>
    collectionMembers?: Record<string, string[]>
    theme: 'light' | 'dark'
    width?: number
  },
) {
  const response = await fetch('/files/render/' + encodeURIComponent(boardId), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      placements: options.placements,
      tab_selections: options.tabSelections ?? {},
      collection_members: options.collectionMembers,
      theme: options.theme,
      width: options.width,
    }),
  })

  if (!response.ok) throw response

  return response.blob()
}
