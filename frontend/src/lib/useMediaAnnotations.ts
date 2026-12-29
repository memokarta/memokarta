import { useCallback, useRef, useState } from 'react'
import type { Item } from '@/gen/mind/v1/board_pb'
import { boardApi, rememberItem } from '@/lib/api'
import { useText } from '@/lib/locale'
import { report, warn } from '@/lib/notice'
import {
  ANNOTATIONS_PROPERTY_KEY,
  emptyAnnotations,
  parseAnnotations,
  serializeAnnotations,
  type AnnotationDocument,
  type MediaAnnotation,
} from './annotations'

type State = {
  itemId: string
  version: number
  doc: AnnotationDocument
  undoStack: AnnotationDocument[]
  dirty: boolean
}

const MAX_UNDO = 40

/**
 * Optimistic, serially-queued persistence for generic media annotations stored
 * in `item.content.properties.annotations`.
 */
export function useMediaAnnotations(
  item: Item | undefined,
  boardId: string | undefined,
  editable: boolean,
) {
  const t = useText()
  const [state, setState] = useState<State>(() => ({
    itemId: item?.id ?? '',
    version: item?.version ?? 0,
    doc: parseAnnotations(item),
    undoStack: [],
    dirty: false,
  }))
  const [saving, setSaving] = useState(false)

  const inFlightRef = useRef(false)
  const pendingDocRef = useRef<{
    itemId: string
    doc: AnnotationDocument
  } | null>(null)

  // Sync local state when switching items or receiving a newer server version
  // while there are no unsaved local edits.
  const currentId = item?.id ?? ''
  const currentVersion = item?.version ?? 0

  if (state.itemId !== currentId) {
    setState({
      itemId: currentId,
      version: currentVersion,
      doc: parseAnnotations(item),
      undoStack: [],
      dirty: false,
    })
  } else if (!state.dirty && !saving && currentVersion > state.version) {
    setState((prev) => ({
      ...prev,
      version: currentVersion,
      doc: parseAnnotations(item),
    }))
  }

  const flush = useCallback(async () => {
    if (inFlightRef.current || !pendingDocRef.current || !boardId) return

    inFlightRef.current = true
    setSaving(true)

    try {
      while (pendingDocRef.current) {
        const next = pendingDocRef.current
        pendingDocRef.current = null

        const { value, tooLarge } = serializeAnnotations(next.doc)

        if (tooLarge) {
          warn(
            t(
              'Too many annotations on this media item. Remove some before adding more.',
              'Слишком много аннотаций на этом файле. Удалите часть перед добавлением новых.',
            ),
          )
          break
        }

        const current = (await boardApi.getItem({ id: next.itemId })).item

        if (!current?.content) break

        const properties = { ...current.content.properties }

        if (value) properties[ANNOTATIONS_PROPERTY_KEY] = value
        else delete properties[ANNOTATIONS_PROPERTY_KEY]

        const { item: saved } = await boardApi.updateItem({
          id: current.id,
          version: current.version,
          content: {
            ...current.content,
            properties,
          },
        })

        if (saved) {
          rememberItem(saved, boardId)
          setState((prev) =>
            prev.itemId === saved.id
              ? { ...prev, version: saved.version, dirty: Boolean(pendingDocRef.current) }
              : prev,
          )
        }
      }

      setState((prev) => (prev.dirty ? { ...prev, dirty: false } : prev))
    } catch (error) {
      setState((prev) => (prev.dirty ? { ...prev, dirty: false } : prev))
      report(error)
    } finally {
      inFlightRef.current = false
      setSaving(false)
    }
  }, [boardId, t])

  const commit = useCallback(
    (
      updater: (prev: AnnotationDocument) => AnnotationDocument,
      recordUndo = true,
    ) => {
      if (!editable || !item || !boardId) return

      setState((prev) => {
        const baseDoc = prev.itemId === item.id ? prev.doc : parseAnnotations(item)
        const nextDoc = updater(baseDoc)
        const { tooLarge } = serializeAnnotations(nextDoc)

        if (tooLarge) {
          warn(
            t(
              'Too many annotations on this media item. Remove some before adding more.',
              'Слишком много аннотаций на этом файле. Удалите часть перед добавлением новых.',
            ),
          )

          return prev
        }

        const nextUndo = recordUndo
          ? [...prev.undoStack.slice(-(MAX_UNDO - 1)), baseDoc]
          : prev.undoStack

        pendingDocRef.current = { itemId: item.id, doc: nextDoc }
        queueMicrotask(() => {
          void flush()
        })

        return {
          ...prev,
          itemId: item.id,
          doc: nextDoc,
          undoStack: nextUndo,
          dirty: true,
        }
      })
    },
    [boardId, editable, flush, item, t],
  )

  const add = useCallback(
    (annotation: MediaAnnotation) => {
      const stamped: MediaAnnotation =
        annotation.createdAt === undefined
          ? { ...annotation, createdAt: Date.now() }
          : annotation

      commit((prev) => ({
        v: 1,
        items: [...prev.items, stamped],
      }))
    },
    [commit],
  )

  const update = useCallback(
    (id: string, patch: Partial<MediaAnnotation>) => {
      commit((prev) => ({
        v: 1,
        items: prev.items.map((entry) =>
          entry.id === id ? ({ ...entry, ...patch } as MediaAnnotation) : entry,
        ),
      }))
    },
    [commit],
  )

  const remove = useCallback(
    (id: string) => {
      commit((prev) => ({
        v: 1,
        items: prev.items.filter((entry) => entry.id !== id),
      }))
    },
    [commit],
  )

  const clearTypes = useCallback(
    (types: readonly string[]) => {
      const set = new Set(types)

      commit((prev) => ({
        v: 1,
        items: prev.items.filter((entry) => !set.has(entry.type)),
      }))
    },
    [commit],
  )

  const undo = useCallback(() => {
    if (!editable || !item || !boardId) return

    setState((prev) => {
      if (!prev.undoStack.length) return prev

      const previousDoc = prev.undoStack[prev.undoStack.length - 1]

      pendingDocRef.current = { itemId: item.id, doc: previousDoc }
      queueMicrotask(() => {
        void flush()
      })

      return {
        ...prev,
        doc: previousDoc,
        undoStack: prev.undoStack.slice(0, -1),
        dirty: true,
      }
    })
  }, [boardId, editable, flush, item])

  return {
    doc: item ? state.doc : emptyAnnotations(),
    saving,
    canUndo: state.undoStack.length > 0,
    add,
    update,
    remove,
    clearTypes,
    undo,
  }
}
