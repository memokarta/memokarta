import { expect, it } from 'vitest'
import * as Y from 'yjs'
import { documentFrom, patchText } from './crdt'

it('merges concurrent edits without splitting emoji', () => {
  const base = documentFrom(new Uint8Array())
  patchText(base.getText('text'), 'a🦊 б')

  const copy = documentFrom(Y.encodeStateAsUpdate(base))
  patchText(base.getText('text'), 'a🌳 б')
  patchText(copy.getText('text'), 'a🦊 быстро')
  Y.applyUpdate(base, Y.encodeStateAsUpdate(copy))

  expect(base.getText('text').toString()).toBe('a🌳 быстро')
})
