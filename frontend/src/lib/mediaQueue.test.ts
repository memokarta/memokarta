import { describe, expect, it } from 'vitest'
import { isGifMedia } from './media'
import { ConcurrencyQueue } from './mediaQueue'

describe('ConcurrencyQueue', () => {
  it('bounds concurrent holders and drains queued waiters in order', async () => {
    const queue = new ConcurrencyQueue(2)
    const order: string[] = []

    const r1 = await queue.acquire()
    const r2 = await queue.acquire()

    const p3 = queue.acquire().then((release) => {
      order.push('third')

      return release
    })
    const p4 = queue.acquire().then((release) => {
      order.push('fourth')

      return release
    })

    // Calling release twice is idempotent and must not over-release.
    r1()
    r1()
    const r3 = await p3
    expect(order).toEqual(['third'])

    r2()
    const r4 = await p4
    expect(order).toEqual(['third', 'fourth'])

    r3()
    r4()
  })

  it('drops aborted waiters without leaking slots', async () => {
    const queue = new ConcurrencyQueue(1)
    const r1 = await queue.acquire()

    const controller = new AbortController()
    const aborted = queue.acquire(controller.signal)
    const next = queue.acquire()

    controller.abort()
    await expect(aborted).rejects.toThrow()

    r1()
    const r2 = await next
    r2()
  })
})

describe('isGifMedia', () => {
  it('detects GIFs by mime type or extension fallback', () => {
    expect(isGifMedia('image/gif', 'anim.bin')).toBe(true)
    expect(isGifMedia('application/octet-stream', 'loop.GIF')).toBe(true)
    expect(isGifMedia('', 'sample.gif')).toBe(true)
    expect(isGifMedia('image/png', 'sample.gif')).toBe(false)
    expect(isGifMedia('image/jpeg', 'photo.jpg')).toBe(false)
  })
})
