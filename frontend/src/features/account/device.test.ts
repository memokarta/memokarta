import { describe, expect, it } from 'vitest'
import { deviceInfo } from './device'

describe('signed-in devices', () => {
  it.each([
    ['Macintosh; Intel Mac OS X 10.15; Firefox/162.0', 'Firefox · macOS'],
    ['Windows NT 10.0 Chrome/133.0 Safari/537.36 Edg/133.0', 'Edge · Windows'],
    [
      'iPhone; CPU iPhone OS like Mac OS X CriOS/117 Safari/604.1',
      'Chrome · iPhone',
    ],
    ['Linux; Android 15 Chrome/112.0 Mobile Safari/537.36', 'Chrome · Android'],
    ['iPad; Version/17.0 Mobile Safari/604.1', 'Safari · iPad'],
    ['unrecognized', ''],
  ])('identifies %s', (agent, expected) => {
    expect(deviceInfo(agent).name).toBe(expected)
  })
})
