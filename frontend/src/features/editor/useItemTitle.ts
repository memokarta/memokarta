import { useCallback, useEffect, useState } from 'react'
import { Code, ConnectError } from '@connectrpc/connect'
import { useMutation } from '@tanstack/react-query'
import type { Item } from '@/gen/mind/v1/board_pb'
import { boardApi, rememberItem, refreshBoard } from '@/lib/api'

type Draft = { base: string; value: string }

class TitleConflict extends Error {
  constructor(readonly current: Item) {
    super('Item was renamed')
  }
}

// Body edits advance the version too. Preserve the latest body and metadata
// while checking whether a collaborator has changed the title itself.
async function rename(id: string, draft: Draft) {
  const { item } = await boardApi.getItem({ id })
  const content = item!.content!
  const title = draft.value.trim()

  if (content.title === title) return item!
  if (content.title !== draft.base) throw new TitleConflict(item!)

  const result = await boardApi.updateItem({
    id,
    version: item!.version,
    content: { ...content, title },
  })

  return result.item!
}

export function useItemTitle({
  id,
  boardId,
  title,
}: {
  id: string
  boardId: string
  title: string
}) {
  const [draft, setDraft] = useState<Draft>()
  const [afterSave, setAfterSave] = useState<() => void>()
  const { mutate, isPending, error, reset } = useMutation({
    mutationFn: (next: Draft) => rename(id, next),
    networkMode: 'always',
    retry: (count, reason) =>
      count === 0 &&
      reason instanceof ConnectError &&
      reason.code === Code.Aborted,
    retryDelay: 0,
    onSuccess(saved, next) {
      rememberItem(saved, boardId)
      void refreshBoard(boardId)
      setDraft((current) =>
        current && current.value !== next.value
          ? { ...current, base: saved.content!.title }
          : undefined,
      )
    },
    onError(reason) {
      setAfterSave(undefined)

      if (reason instanceof TitleConflict) rememberItem(reason.current, boardId)
    },
  })
  const saving = !!draft || isPending
  const save = useCallback(() => {
    if (!draft || isPending || error) return

    if (draft.value.trim() === draft.base) {
      setDraft(undefined)

      return
    }

    mutate(draft)
  }, [draft, isPending, error, mutate])

  useEffect(() => {
    if (error || isPending) return
    if (!draft) return afterSave?.()

    const timer = window.setTimeout(save, afterSave ? 0 : 650)

    return () => window.clearTimeout(timer)
  }, [draft, isPending, error, save, afterSave])

  useEffect(() => {
    if (!saving) return

    function warn(event: BeforeUnloadEvent) {
      event.preventDefault()
    }

    window.addEventListener('beforeunload', warn)

    return () => window.removeEventListener('beforeunload', warn)
  }, [saving])

  return {
    value: draft?.value ?? title,
    saving,
    error,
    conflict: error instanceof TitleConflict,
    save,
    leave(action: () => void) {
      if (error) return
      if (saving) setAfterSave(() => action)
      else action()
    },
    edit(value: string) {
      setDraft((current) => ({ base: current?.base ?? title, value }))
    },
    retry() {
      if (!draft) return

      mutate(error instanceof TitleConflict ? { ...draft, base: title } : draft)
    },
    discard() {
      reset()
      setDraft(undefined)
    },
  }
}
