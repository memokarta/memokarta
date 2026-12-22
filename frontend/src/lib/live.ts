import { useEffect, useRef, useState } from 'react'
import { cache, refreshBoard } from './api'
import { useText } from './locale'
import { dismiss, warn } from './notice'

type SyncMessage = {
  type: 'sync'
  epoch: number
  version: number
  state: string
}

type Cursor = {
  type: 'cursor'
  peer: string
  name: string
  x: number
  y: number
  selection: string[]
}

export type LiveMessage =
  | SyncMessage
  | Cursor
  | { type: 'leave'; peer: string }
  | { type: 'ack'; sequence: number; version: number }
  | { type: 'refresh' | 'unavailable' | 'access' | 'replaced' | 'pong' }

export function liveSocket(
  id: string,
  receive: (event: LiveMessage) => void,
  status: (connected: boolean) => void,
) {
  let socket: WebSocket
  let timer: number
  let closed = false
  let delay = 500

  function open() {
    socket = new WebSocket('/live/' + encodeURIComponent(id))
    socket.onopen = () => {
      delay = 500
      status(true)
    }
    socket.onmessage = (event) => {
      const message = JSON.parse(event.data) as LiveMessage

      if (message.type === 'unavailable') closed = true
      receive(message)
    }
    socket.onclose = () => {
      status(false)

      if (closed) return

      timer = window.setTimeout(open, delay)
      delay = Math.min(8000, delay * 2)
    }
  }

  open()

  return {
    send(message: unknown) {
      if (socket.readyState !== WebSocket.OPEN) return false

      socket.send(JSON.stringify(message))

      return true
    },
    close() {
      closed = true
      window.clearTimeout(timer)
      socket.onclose = null
      socket.onmessage = null
      socket.close()
    },
  }
}

export function useOfflineWarning(offline: boolean) {
  const t = useText()

  useEffect(() => {
    if (!offline) return

    let id: number | undefined
    const timer = window.setTimeout(() => {
      id = warn(
        t(
          'Live updates are paused. Keep this tab open to sync changes.',
          'Обновления приостановлены. Оставьте вкладку открытой для синхронизации.',
        ),
      )
    }, 2500)

    return () => {
      window.clearTimeout(timer)

      if (id) dismiss(id)
    }
  }, [offline, t])
}

export function usePresence(board: string, enabled: boolean) {
  const connection = useRef<ReturnType<typeof liveSocket> | null>(null)
  const last = useRef(0)
  const [peers, setPeers] = useState<Map<string, Cursor>>(() => new Map())
  const [connected, setConnected] = useState(false)

  useOfflineWarning(enabled && !connected)

  useEffect(() => {
    if (!enabled) return

    let debounce: number | undefined
    const socket = liveSocket(
      board,
      (message) => {
        switch (message.type) {
          case 'cursor':
            setPeers((previous) => new Map(previous).set(message.peer, message))
            break
          case 'leave':
            setPeers((previous) => {
              const next = new Map(previous)
              next.delete(message.peer)

              return next
            })
            break
          case 'access':
          case 'unavailable':
            cache.removeQueries({ type: 'inactive' })
            void cache.invalidateQueries()
            break
          case 'refresh':
            if (debounce === undefined) {
              debounce = window.setTimeout(() => {
                debounce = undefined
                void refreshBoard(board)
              }, 90)
            }
        }
      },
      (live) => {
        setConnected(live)

        if (!live) setPeers(new Map())
      },
    )
    connection.current = socket

    return () => {
      socket.close()
      window.clearTimeout(debounce)
    }
  }, [board, enabled])

  function cursor(x: number, y: number, selection: string[]) {
    const now = performance.now()

    if (now - last.current < 45) return

    last.current = now
    connection.current?.send({ type: 'cursor', x, y, selection })
  }

  return { peers: [...peers.values()], connected, cursor }
}
