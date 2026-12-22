import type { IncomingMessage } from 'node:http'
import { describe, expect, it } from 'vitest'
import { forwardLoopback } from './backend'

const target = '127.0.0.1:5173'

function request(host: string, origin?: string) {
  return {
    method: 'POST',
    headers: { host, origin },
    socket: { remoteAddress: '127.0.0.1' },
  } as IncomingMessage
}

describe('dev tunnel forwarding', () => {
  it.each(['localhost:5173', 'localhost:43210', '127.0.0.1:43210', '[::1]:43210'])(
    'accepts same-origin requests through %s',
    (host) => {
      const req = request(host, 'http://' + host)
      forwardLoopback(req, target)

      expect(req.headers).toEqual({ host: target, origin: 'http://' + target })
    },
  )

  it('preserves the origin requirement for WebSocket upgrades', () => {
    const req = request('localhost:43210')
    req.method = 'GET'
    req.headers.upgrade = 'websocket'
    forwardLoopback(req, target)

    expect(req.headers.host).toBe('localhost:43210')
    expect(req.headers.origin).toBeUndefined()

    req.headers.origin = 'http://localhost:43210'
    forwardLoopback(req, target)

    expect(req.headers.host).toBe(target)
    expect(req.headers.origin).toBe('http://' + target)
  })

  it('forwards a plain GET without inventing an Origin header', () => {
    const req = request('localhost:43210')
    req.method = 'GET'
    forwardLoopback(req, target)

    expect(req.headers.host).toBe(target)
    expect(req.headers.origin).toBeUndefined()
  })

  it('leaves matching loopback headers alone on a non-local connection', () => {
    const req = request('localhost:43210', 'http://localhost:43210')
    Object.assign(req.socket, { remoteAddress: '192.0.2.1' })
    forwardLoopback(req, target)

    expect(req.headers.host).toBe('localhost:43210')
    expect(req.headers.origin).toBe('http://localhost:43210')
  })

  it.each([
    ['localhost:43210', 'http://localhost:43211'],
    ['localhost:43210', 'http://example.org'],
    ['localhost:43210', 'null'],
    ['localhost:43210', undefined],
    ['localhost.example.org:43210', 'http://localhost.example.org:43210'],
    ['192.0.2.1:43210', 'http://192.0.2.1:43210'],
  ])('leaves untrusted pairs unchanged for %s and %s', (host, origin) => {
    const req = request(host, origin)
    forwardLoopback(req, target)

    expect(req.headers).toEqual({ host, origin })
  })
})
