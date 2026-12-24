import { useMemo } from 'react'
import { useEditorState, type Editor } from '@tiptap/react'
import { RowShimmers } from '@/components/Shimmer'
import { useText } from '@/lib/locale'
import { useLiveText } from './Body'
import { ItemSheet, type EditorProps } from './ItemSheet'
import { RichText, useRichEditor } from './RichText'
import './document.css'

const russianPlurals = new Intl.PluralRules('ru')

function WordCount({ editor }: { editor: Editor }) {
  const t = useText()
  const doc = useEditorState({
    editor,
    selector: ({ editor }) => editor.state.doc,
    equalityFn: Object.is,
  })
  const count = useMemo(() => {
    const text = doc.textBetween(
      0,
      doc.content.size,
      ' ',
      ' ',
    )

    return text.match(/\S+/gu)?.length ?? 0
  }, [doc])
  const form = russianPlurals.select(count)
  const russian = form === 'one' ? 'слово' : form === 'few' ? 'слова' : 'слов'

  return (
    <span className="item-count">
      {count.toLocaleString(t('en', 'ru'))}{' '}
      {t(count === 1 ? 'word' : 'words', russian)}
    </span>
  )
}

export default function DocumentEditor(props: EditorProps) {
  const live = useLiveText(props)
  const editor = useRichEditor(live.doc, live.enabled)

  return (
    <ItemSheet
      {...props}
      live={live}
      focusBody={() => {
        if (!editor || editor.isDestroyed) return

        editor.commands.setTextSelection(0)
        editor.view.focus()
      }}
      counter={editor && <WordCount editor={editor} />}
    >
      {editor ? (
        <RichText
          editor={editor}
          workspaceId={props.workspaceId}
          itemId={props.item.id}
        />
      ) : (
        <RowShimmers />
      )}
    </ItemSheet>
  )
}
