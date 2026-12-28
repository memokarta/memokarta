import { useMemo, useState } from 'react'
import { Code, ConnectError } from '@connectrpc/connect'
import {
  useIsMutating,
  useMutation,
  useMutationState,
} from '@tanstack/react-query'
import type { Board, Item } from '@/gen/mind/v1/board_pb'
import {
  boardApi,
  cache,
  cancelBoardRefresh,
  rememberItem,
  scheduleBoardRefresh,
} from '@/lib/api'
import { report } from '@/lib/notice'
import { inverse, type Change } from './model'
import {
  projectLayout,
  projectCard,
  type LayoutEdit,
  type CardEdit,
} from './projection'

type History = {
  past: Change[]
  future: Change[]
}

type Operation = 'edit' | 'undo' | 'redo'

export function useProjectedBoard(boardId: string, board?: Board) {
  const layouts = useMutationState({
    filters: { mutationKey: ['layout', boardId], status: 'pending' },
    select: (mutation) => mutation.state.variables as LayoutEdit,
  })
  const edits = useMutationState({
    filters: { mutationKey: ['edits', boardId], status: 'pending' },
    select: (mutation) => mutation.state.variables as CardEdit,
  })

  return useMemo(() => {
    if (!board?.canEdit) return board

    const view = layouts.reduce(
      (current, edit) => projectLayout(current, edit),
      board,
    )

    if (!edits.length) return view

    return {
      ...view,
      items: view.items.map((item) => edits.reduce(projectCard, item)),
    }
  }, [board, layouts, edits])
}

export function useApplyChanges(boardId: string) {
  return useMutation({
    mutationKey: ['layout', boardId],
    scope: { id: boardId },
    mutationFn: ({ change }: LayoutEdit) =>
      boardApi.applyChanges({
        ...change,
        operationId: crypto.randomUUID(),
        boardId,
      }),
    onMutate() {
      cancelBoardRefresh(boardId)
    },
    onSuccess({ version }, edit) {
      const pick = edit.change.pick

      if (pick) {
        void cache.invalidateQueries({
          queryKey: ['collection', pick.collectionId],
        })
      }

      cache.setQueryData<Board>(['board', boardId], (current) =>
        current?.canEdit
          ? projectLayout(
              current,
              edit,
              version,
            )
          : current,
      )
    },
    onSettled() {
      scheduleBoardRefresh(boardId)
    },
  })
}

export function useCardEdits(boardId: string) {
  const { mutate } = useMutation({
    mutationKey: ['edits', boardId],
    scope: { id: boardId },
    mutationFn(edit: CardEdit) {
      const current = cache.getQueryData<Board>(['board', boardId])
      const item = current?.items.find((entry) => entry.id === edit.id)

      if (!current?.canEdit || !item) {
        throw new ConnectError('Unavailable', Code.NotFound)
      }

      const next = projectCard(item, edit)

      if (next === item) throw new ConnectError('Changed', Code.Aborted)

      return boardApi.updateItem({
        id: item.id,
        version: item.version,
        content: next.content,
      })
    },
    onSuccess({ item }) {
      rememberItem(item!, boardId)
    },
    onError: report,
    onSettled() {
      scheduleBoardRefresh(boardId)
    },
  })

  function toggle(item: Item, index: number) {
    const before = item.content!.text
      .split('\n')
      .filter(Boolean)[index]
    const after = before.startsWith('[x] ')
      ? before.slice(4)
      : '[x] ' + before

    mutate({ field: 'text', id: item.id, index, before, after })
  }

  return { toggle, update: mutate }
}

export function useChanges(board: Board) {
  const [history, setHistory] = useState<History>({ past: [], future: [] })
  const boardId = board.board!.id
  const mutation = useApplyChanges(boardId)
  const pending = useIsMutating({ mutationKey: ['layout', boardId] }) > 0

  function run(change: Change, op: Operation) {
    const undo = inverse(board, change)

    return mutation.mutateAsync({ change }).then(() => {
      setHistory((current) =>
        op === 'undo'
          ? {
              past: current.past.slice(0, -1),
              future: [...current.future, undo],
            }
          : {
              past: [...current.past.slice(-49), undo],
              future: op === 'redo' ? current.future.slice(0, -1) : [],
            },
      )
    })
  }

  function step(op: 'undo' | 'redo') {
    const change = (op === 'undo' ? history.past : history.future).at(-1)

    if (change && !pending) void run(change, op).catch(report)
  }

  return {
    save: (change: Change) => run(change, 'edit'),
    pending,
    canUndo: Boolean(history.past.length) && !pending,
    canRedo: Boolean(history.future.length) && !pending,
    undo: () => step('undo'),
    redo: () => step('redo'),
  }
}
