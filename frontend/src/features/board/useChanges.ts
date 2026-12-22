import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import type { Board } from '@/gen/mind/v1/board_pb'
import { boardApi, refreshBoard } from '@/lib/api'
import { report } from '@/lib/notice'
import { inverse, type Change } from './model'

type History = {
  past: Change[]
  future: Change[]
}

type Operation = 'edit' | 'undo' | 'redo'

export function useChanges(board: Board) {
  const [history, setHistory] = useState<History>({ past: [], future: [] })
  const boardId = board.board!.id
  const mutation = useMutation({
    scope: { id: boardId },
    mutationFn: async ({ change, op }: { change: Change; op: Operation }) => {
      const undo = inverse(board, change)
      const operationId = crypto.randomUUID()

      await boardApi.applyChanges({ ...change, operationId, boardId })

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
    },
    onError: report,
    onSettled: () => refreshBoard(boardId),
  })

  function step(op: 'undo' | 'redo') {
    const change = (op === 'undo' ? history.past : history.future).at(-1)

    if (change && !mutation.isPending) mutation.mutate({ change, op })
  }

  return {
    save: (change: Change) => mutation.mutateAsync({ change, op: 'edit' }),
    pending: mutation.isPending,
    canUndo: Boolean(history.past.length) && !mutation.isPending,
    canRedo: Boolean(history.future.length) && !mutation.isPending,
    undo: () => step('undo'),
    redo: () => step('redo'),
  }
}
