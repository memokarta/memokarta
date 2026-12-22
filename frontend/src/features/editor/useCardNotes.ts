import { useMemo, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { Code, ConnectError } from '@connectrpc/connect'
import { equals } from '@bufbuild/protobuf'
import {
  CardNoteSchema,
  type CardNote,
  type Item,
  type NoteAnchor,
} from '@/gen/mind/v1/board_pb'
import { boardApi, rememberItem, scheduleBoardRefresh } from '@/lib/api'
import { report } from '@/lib/notice'
import { lineKey } from './LineNotes'

type Edit = { previous?: CardNote; next?: CardNote }

function apply(notes: CardNote[], { previous, next }: Edit) {
  if (!previous) return [...notes, next!]
  if (!next) return notes.filter((note) => note.id !== previous.id)

  return notes.map((note) => (note.id === previous.id ? next : note))
}

export function useCardNotes({
  item,
  boardId,
  initialNotes,
}: {
  item: Item
  boardId: string
  initialNotes?: boolean
}) {
  const [popup, open] = useState<HTMLButtonElement | 'card' | null>(
    initialNotes ? 'card' : null,
  )
  const [selected, select] = useState<NoteAnchor>()
  const save = useMutation({
    mutationFn: async (change: Edit) => {
      // Text edits advance the card independently. Rebase only if the note
      // being changed is still exactly the one we displayed.
      const current = (await boardApi.getItem({ id: item.id })).item!
      const entries = current.content!.notes

      if (change.previous) {
        const previous = entries.find((note) => note.id === change.previous!.id)

        if (!previous || !equals(
          CardNoteSchema,
          previous,
          change.previous,
        )) {
          throw new ConnectError('Note changed', Code.Aborted)
        }
      }

      return boardApi.setNotes({
        id: item.id,
        version: current.version,
        notes: apply(entries, change),
      })
    },
    onSuccess({ item }) {
      rememberItem(item!, boardId)
    },
    onError: report,
    onSettled: () => scheduleBoardRefresh(boardId),
  })
  const entries = item.content!.notes
  const notes = useMemo(
    () => (save.isPending ? apply(entries, save.variables) : entries),
    [entries, save.isPending, save.variables],
  )
  const markers = useMemo(() => {
    const markers = new Map<string, 'info' | 'action' | 'resolved'>()

    for (const note of notes) {
      if (!note.anchor || note.anchor.detached) continue

      const key = lineKey(note.anchor)
      const current = markers.get(key)

      if (current === 'action' || (current && note.resolved)) continue

      markers.set(
        key,
        note.resolved ? 'resolved' : note.kind === 'action' ? 'action' : 'info',
      )
    }

    return markers
  }, [notes])

  function showLine(anchor: NoteAnchor, element: HTMLButtonElement) {
    select(anchor)
    open(element)
  }

  return { notes, markers, selected, select, save, popup, open, showLine }
}

export type CardDiscussion = ReturnType<typeof useCardNotes>
