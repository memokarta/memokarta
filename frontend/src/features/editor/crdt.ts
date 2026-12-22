import * as Y from 'yjs'
import { cache } from '@/lib/api'
import { liveSocket } from '@/lib/live'

export type SyncStatus =
  'offline' | 'saving' | 'saved' | 'replaced' | 'unavailable'

function base64(data: Uint8Array) {
  let value = ''

  for (let index = 0; index < data.length; index += 8192) {
    value += String.fromCharCode(...data.subarray(index, index + 8192))
  }

  return btoa(value)
}

function binary(value: string) {
  return Uint8Array.from(atob(value), (c) => c.charCodeAt(0))
}

export function documentFrom(state: Uint8Array) {
  const doc = new Y.Doc()

  if (state.length) Y.applyUpdate(doc, state)

  return doc
}

// Apply the changed range so a keystroke preserves concurrent inserts elsewhere.
export function patchText(text: Y.Text, next: string) {
  const before = Array.from(text.toString())
  const after = Array.from(next)
  let prefix = 0
  let suffix = 0

  while (prefix < before.length && before[prefix] === after[prefix]) prefix++

  while (
    suffix < Math.min(before.length, after.length) - prefix &&
    before.at(-suffix - 1) === after.at(-suffix - 1)
  )
    suffix++

  const start = before.slice(0, prefix).join('').length
  const remove = before.slice(prefix, before.length - suffix).join('').length
  const insert = after.slice(prefix, after.length - suffix).join('')

  text.doc?.transact(() => {
    if (remove) text.delete(start, remove)
    if (insert) text.insert(start, insert)
  })
}

export function synchronize(
  doc: Y.Doc,
  id: string,
  epoch: number,
  editable: boolean,
  setStatus: (status: SyncStatus) => void,
) {
  let pending: Uint8Array[] = []
  let sequence = 0
  let sent = 0
  let timer: number | undefined
  let disposing = false
  let blocked = false
  const remote = Symbol('remote')

  function flush() {
    timer = undefined

    if (!pending.length || blocked) return

    const update = base64(Y.mergeUpdates(pending))

    if (socket.send({ type: 'edit', epoch, update, sequence: ++sequence })) {
      sent = pending.length
    } else {
      setStatus('offline')
    }
  }

  function changed(update: Uint8Array, origin: unknown) {
    if (origin === remote || !editable || blocked) return

    pending.push(update)
    setStatus('saving')
    window.clearTimeout(timer)
    timer = window.setTimeout(flush, 250)
  }

  const socket = liveSocket(
    id,
    (event) => {
      if (
        event.type === 'replaced' ||
        (event.type === 'sync' && event.epoch !== epoch)
      ) {
        blocked = true
        setStatus('replaced')
        socket.close()
      } else if (event.type === 'sync') {
        if (event.state) Y.applyUpdate(doc, binary(event.state), remote)
        if (!pending.length) setStatus('saved')
        else if (!sent) flush()
      } else if (event.type === 'ack' && event.sequence === sequence) {
        pending = pending.slice(sent)
        sent = 0

        if (!pending.length) {
          setStatus('saved')

          if (disposing) socket.close()
        }
      } else if (event.type === 'refresh') {
        void cache.invalidateQueries({ queryKey: ['reference'] })
      } else if (event.type === 'unavailable') {
        blocked = true
        setStatus('unavailable')
        void cache.invalidateQueries({ queryKey: ['item', id] })
      }
    },
    (connected) => {
      if (!connected && !blocked) {
        sent = 0
        setStatus('offline')
      }
    },
  )

  doc.on('update', changed)

  function preventLoss(event: BeforeUnloadEvent) {
    if (pending.length) event.preventDefault()
  }

  window.addEventListener('beforeunload', preventLoss)

  return () => {
    doc.off('update', changed)
    window.removeEventListener('beforeunload', preventLoss)
    window.clearTimeout(timer)
    disposing = true

    if (!pending.length || blocked) {
      socket.close()
    } else {
      flush()
      window.setTimeout(() => socket.close(), 10_000)
    }
  }
}
