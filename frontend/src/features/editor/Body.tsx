import { useEffect, useState, useSyncExternalStore } from 'react'
import { EditorContent, useEditor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import Collaboration from '@tiptap/extension-collaboration'
import {
  Bold,
  Heading2,
  Italic,
  List,
  ListOrdered,
  Quote,
  Redo2,
  Undo2,
} from 'lucide-react'
import type * as Y from 'yjs'
import type { Item } from '@/gen/mind/v1/board_pb'
import { IconButton } from '@/components/kit'
import { useText } from '@/lib/locale'
import { documentFrom, patchText, synchronize, type SyncStatus } from './crdt'

function RichText({ doc, editable }: { doc: Y.Doc; editable: boolean }) {
  const t = useText()
  const editor = useEditor(
    {
      extensions: [
        StarterKit.configure({ undoRedo: false, link: { openOnClick: false } }),
        Collaboration.configure({ document: doc }),
      ],
      editorProps: {
        attributes: {
          class: 'prose-body',
          role: 'textbox',
          'aria-label': t('Document text', 'Текст документа'),
        },
      },
      editable,
    },
    [doc, editable],
  )

  if (!editor) return null

  return (
    <section className="rich-editor">
      {editable && (
        <div
          className="format-bar"
          onMouseDown={(event) => event.preventDefault()}
        >
          <IconButton
            label={t('Heading', 'Заголовок')}
            onClick={() =>
              editor.chain().focus().toggleHeading({ level: 2 }).run()
            }
          >
            <Heading2 />
          </IconButton>
          <IconButton
            label={t('Bold', 'Жирный')}
            onClick={() => editor.chain().focus().toggleBold().run()}
          >
            <Bold />
          </IconButton>
          <IconButton
            label={t('Italic', 'Курсив')}
            onClick={() => editor.chain().focus().toggleItalic().run()}
          >
            <Italic />
          </IconButton>
          <IconButton
            label={t('Bullets', 'Список')}
            onClick={() => editor.chain().focus().toggleBulletList().run()}
          >
            <List />
          </IconButton>
          <IconButton
            label={t('Numbered list', 'Нумерация')}
            onClick={() => editor.chain().focus().toggleOrderedList().run()}
          >
            <ListOrdered />
          </IconButton>
          <IconButton
            label={t('Quote', 'Цитата')}
            onClick={() => editor.chain().focus().toggleBlockquote().run()}
          >
            <Quote />
          </IconButton>
          <IconButton
            label={t('Undo', 'Отменить')}
            onClick={() => editor.chain().focus().undo().run()}
          >
            <Undo2 />
          </IconButton>
          <IconButton
            label={t('Redo', 'Повторить')}
            onClick={() => editor.chain().focus().redo().run()}
          >
            <Redo2 />
          </IconButton>
        </div>
      )}
      <EditorContent editor={editor} />
    </section>
  )
}

function PlainText({
  doc,
  editable,
  checklist,
}: {
  doc: Y.Doc
  editable: boolean
  checklist: boolean
}) {
  const t = useText()
  const text = doc.getText('text')
  const value = useSyncExternalStore(
    (notify) => {
      text.observe(notify)

      return () => text.unobserve(notify)
    },
    () => text.toString(),
  )

  return (
    <textarea
      rows={8}
      placeholder={
        checklist
          ? t('One task per line', 'Каждая задача с новой строки')
          : t('Write here…', 'Напишите здесь…')
      }
      value={value}
      aria-label={t('Card text', 'Текст карточки')}
      readOnly={!editable}
      onChange={(event) => patchText(text, event.target.value)}
    />
  )
}

type Props = {
  item: Item
  state: Uint8Array
  editable: boolean
  reload: () => void
}

export function Body({ item, state, editable, reload }: Props) {
  const t = useText()
  const [doc] = useState(() => documentFrom(state))
  const [status, setStatus] = useState<SyncStatus>('saved')

  useEffect(
    () => synchronize(doc, item.id, item.epoch, editable, setStatus),
    [doc, item.id, item.epoch, editable],
  )

  const messages = {
    saved: t('Saved', 'Сохранено'),
    saving: t('Saving…', 'Сохранение…'),
    offline: t('Reconnecting…', 'Восстанавливаем соединение…'),
    replaced: t(
      'A newer version replaced this text. Reload to continue.',
      'Текст заменён. Обновите, чтобы продолжить.',
    ),
    unavailable: t('Editing session ended.', 'Сеанс редактирования завершён.'),
  }
  const enabled = editable && status !== 'replaced' && status !== 'unavailable'

  return (
    <div className="stack gap-2">
      {item.kind === 'document' ? (
        <RichText doc={doc} editable={enabled} />
      ) : (
        <PlainText
          doc={doc}
          editable={enabled}
          checklist={item.kind === 'checklist'}
        />
      )}
      <small className="between">
        <span>{messages[status]}</span>
        {!enabled && editable && (
          <button className="text-primary" onClick={reload}>
            {t('Reload', 'Обновить')}
          </button>
        )}
      </small>
    </div>
  )
}
