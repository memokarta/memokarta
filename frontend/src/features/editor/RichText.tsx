import { useState } from 'react'
import { EditorContent, useEditor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import Collaboration from '@tiptap/extension-collaboration'
import {
  Bold,
  Heading2,
  Italic,
  Link2,
  List,
  ListOrdered,
  Quote,
  Redo2,
  Undo2,
} from 'lucide-react'
import type * as Y from 'yjs'
import { IconButton } from '@/components/kit'
import { useText } from '@/lib/locale'
import { Search } from '../search/Search'
import { CardReference } from './CardReference'

export default function RichText({
  doc,
  workspaceId,
  itemId,
  editable,
}: {
  doc: Y.Doc
  workspaceId?: string
  itemId: string
  editable: boolean
}) {
  const t = useText()
  const [linking, setLinking] = useState(false)
  const editor = useEditor(
    {
      extensions: [
        StarterKit.configure({ undoRedo: false, link: { openOnClick: false } }),
        Collaboration.configure({ document: doc }),
        CardReference,
      ],
      autofocus: editable ? 'start' : false,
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
            label={t('Link a card', 'Ссылка на карточку')}
            onClick={() => setLinking(true)}
          >
            <Link2 />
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
      {linking && workspaceId && (
        <Search
          workspaceId={workspaceId}
          exclude={itemId}
          close={() => setLinking(false)}
          open={(item) => {
            setLinking(false)
            editor
              .chain()
              .focus()
              .insertContent({
                type: CardReference.name,
                attrs: { itemId: item.id },
              })
              .run()
          }}
        />
      )}
    </section>
  )
}
