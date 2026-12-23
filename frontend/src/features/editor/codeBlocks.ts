import { Extension } from '@tiptap/react'
import type { Node } from '@tiptap/pm/model'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { parseDiffLanguage } from './fences'
import { loadSyntax } from './syntax'
import './syntax.css'

const key = new PluginKey<DecorationSet>('syntax')

// The document stores the language and plain text. Colors are local decorations
// and never enter collaboration updates, clipboard text or undo history.
async function colors(node: Node) {
  const language = node.attrs.language
  const highlight = typeof language === 'string' && await loadSyntax(language)
  const tokens = highlight && highlight(node.textContent)

  if (!tokens) return []

  return tokens.flat().filter(({ color }) => color && color !== 'var(--shiki-foreground)')
}

export const CodeBlocks = Extension.create({
  name: 'codeColors',
  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key,
        state: {
          init: () => DecorationSet.empty,
          apply(transaction, previous) {
            return transaction.getMeta(key) ?? previous.map(
              transaction.mapping,
              transaction.doc,
            )
          },
        },
        props: {
          decorations: (state) => key.getState(state),
        },
        view(view) {
          const cache = new WeakMap<Node, ReturnType<typeof colors>>()
          let timer: ReturnType<typeof setTimeout>

          async function refresh() {
            const { doc } = view.state
            const blocks: { node: Node; pos: number }[] = []

            doc.descendants((node, pos) => {
              if (node.type.name !== 'codeBlock') return

              const language = node.attrs.language

              if (
                typeof language === 'string' &&
                language &&
                !parseDiffLanguage(language).isDiff
              ) {
                blocks.push({ node, pos })
              }

              return false
            })

            if (!blocks.length && key.getState(view.state) === DecorationSet.empty) return

            const lines = await Promise.all(blocks.map(({ node, pos }) => {
              const pending = cache.get(node) ?? colors(node)

              cache.set(node, pending)

              return pending.then((tokens) => tokens.map(({ offset, content, color }) => {
                const start = pos + 1 + offset

                return Decoration.inline(
                  start,
                  start + content.length,
                  { style: 'color:' + color },
                )
              }))
            }))

            if (view.isDestroyed || doc !== view.state.doc) return

            const result = DecorationSet.create(doc, lines.flat())

            view.dispatch(view.state.tr.setMeta(key, result))
          }

          function queue() {
            clearTimeout(timer)
            timer = setTimeout(() => void refresh(), 120)
          }

          queue()

          return {
            update(current, previous) {
              if (current.state.doc !== previous.doc) queue()
            },
            destroy: () => clearTimeout(timer),
          }
        },
      }),
    ]
  },
})
