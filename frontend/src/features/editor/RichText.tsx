import { Fragment, useLayoutEffect, useRef, useState } from 'react'
import {
  EditorContent,
  ReactNodeViewRenderer,
  useEditor,
  useEditorState,
  type Editor,
  type Node,
} from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import Collaboration from '@tiptap/extension-collaboration'
import {
  Bold,
  Check,
  ChevronDown,
  CodeXml,
  FileDiff,
  Heading1,
  Heading2,
  Heading3,
  ImagePlus,
  Italic,
  Link2,
  List,
  ListOrdered,
  ListTodo,
  Quote,
  Redo2,
  Strikethrough,
  Table2,
  Type,
  Undo2,
} from 'lucide-react'
import type * as Y from 'yjs'
import { IconButton } from '@/components/kit'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { uploadFile } from '@/lib/api'
import { useText } from '@/lib/locale'
import { report, warn } from '@/lib/notice'
import { Search } from '../search/Search'
import { CardReference } from './CardReference'
import { DocumentCodeBlock } from './DocumentCodeBlock'
import {
  DocumentImage,
  DocumentMarkdownExtensions,
  insertTable,
} from './DocumentExtensions'
import { DocumentMarkers } from './DocumentMarkers'
import { CodeBlocks } from './codeBlocks'
import { parseDiffLanguage } from './fences'
import { SyntaxInput } from './SyntaxInput'

const DocumentStarterKit = StarterKit.extend({
  addExtensions() {
    return (this.parent?.() ?? []).map((extension) =>
      extension.name === 'codeBlock'
        ? (extension as Node).extend({
            addNodeView: () => ReactNodeViewRenderer(DocumentCodeBlock),
          })
        : extension,
    )
  },
})

export function useRichEditor(doc: Y.Doc, editable: boolean) {
  const t = useText()

  return useEditor(
    {
      extensions: [
        DocumentStarterKit.configure({
          undoRedo: false,
          trailingNode: false,
          link: { openOnClick: false },
        }),
        Collaboration.configure({ document: doc }),
        CardReference,
        ...DocumentMarkdownExtensions,
        CodeBlocks,
      ],
      autofocus: false,
      editorProps: {
        handleClick(_, __, event) {
          if (!editable || event.button !== 0) return false
          if (!(event.target instanceof Element)) return false

          const link = event.target.closest<HTMLAnchorElement>(
            'a[href^="https://" i], a[href^="http://" i]',
          )

          if (!link) return false

          event.preventDefault()
          window.open(link.href, '_blank', 'noopener,noreferrer')

          return true
        },
        attributes: {
          class: 'prose-body',
          role: 'textbox',
          'aria-multiline': 'true',
          'aria-readonly': String(!editable),
          'aria-label': t('Document text', 'Текст документа'),
          'data-placeholder': editable
            ? t('Start writing…', 'Начните писать…')
            : t('This document is empty.', 'Документ пока пуст.'),
        },
      },
      editable,
    },
    [doc, editable],
  )
}

function FormatBar({
  editor,
  link,
  image,
}: {
  editor: Editor
  link: () => void
  image: () => void
}) {
  const t = useText()
  const active = useEditorState({
    editor,
    selector: ({ editor }) => ({
      heading: editor.getAttributes('heading').level,
      bold: editor.isActive('bold'),
      italic: editor.isActive('italic'),
      strike: editor.isActive('strike'),
      bullet: editor.isActive('bulletList'),
      ordered: editor.isActive('orderedList'),
      tasks: editor.isActive('taskList'),
      quote: editor.isActive('blockquote'),
      code: editor.isActive('codeBlock'),
      language: editor.getAttributes('codeBlock').language as string | null,
      undo: editor.can().undo(),
      redo: editor.can().redo(),
    }),
  })
  const isDiff = active.code && parseDiffLanguage(active.language ?? '').isDiff
  const styles = [
    {
      label: t('Text', 'Текст'),
      icon: Type,
      active: !active.heading && !active.code,
      run: () => editor.chain().focus().setParagraph().run(),
    },
    ...([1, 2, 3] as const).map((level) => ({
      label: t('Heading', 'Заголовок') + ' ' + level,
      icon: [Heading1, Heading2, Heading3][level - 1],
      active: active.heading === level,
      run: () => editor.chain().focus().setHeading({ level }).run(),
    })),
    {
      label: t('Code block', 'Блок кода'),
      icon: CodeXml,
      active: active.code && !isDiff,
      run: () => editor.chain().focus().toggleCodeBlock().run(),
    },
    {
      label: t('Diff', 'Сравнение'),
      icon: FileDiff,
      active: isDiff,
      run: () =>
        isDiff
          ? editor.chain().focus().setParagraph().run()
          : editor.chain().focus().setCodeBlock({ language: 'diff' }).run(),
    },
  ]
  const current = styles.find((style) => style.active) ?? styles[0]
  const actions = [
    {
      label: t('Bold', 'Жирный'),
      shortcut: '⌘ B',
      icon: Bold,
      active: active.bold,
      run: () => editor.chain().focus().toggleBold().run(),
    },
    {
      label: t('Italic', 'Курсив'),
      shortcut: '⌘ I',
      icon: Italic,
      active: active.italic,
      run: () => editor.chain().focus().toggleItalic().run(),
    },
    {
      label: t('Strikethrough', 'Зачёркнутый'),
      shortcut: '⇧ ⌘ S',
      icon: Strikethrough,
      wide: true,
      active: active.strike,
      run: () => editor.chain().focus().toggleStrike().run(),
    },
    {
      label: t('Bullets', 'Список'),
      icon: List,
      wide: true,
      divider: true,
      active: active.bullet,
      run: () => editor.chain().focus().toggleBulletList().run(),
    },
    {
      label: t('Numbered list', 'Нумерация'),
      icon: ListOrdered,
      wide: true,
      active: active.ordered,
      run: () => editor.chain().focus().toggleOrderedList().run(),
    },
    {
      label: t('Task list', 'Список задач'),
      icon: ListTodo,
      wide: true,
      active: active.tasks,
      run: () => editor.chain().focus().toggleList('taskList', 'taskItem').run(),
    },
    {
      label: t('Quote', 'Цитата'),
      icon: Quote,
      wide: true,
      active: active.quote,
      run: () => editor.chain().focus().toggleBlockquote().run(),
    },
    {
      label: t('Table', 'Таблица'),
      icon: Table2,
      wide: true,
      active: false,
      run: () => insertTable(editor),
    },
  ]

  return (
    <div
      className="format-bar"
      role="group"
      aria-label={t('Text formatting', 'Форматирование текста')}
      onMouseDown={(event) => {
        if (!(event.target instanceof HTMLInputElement)) event.preventDefault()
      }}
    >
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            className="format-style"
            aria-label={t('Text style', 'Стиль текста')}
          >
            <current.icon />
            <span>{current.label}</span>
            <ChevronDown />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          sideOffset={9}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            if (!editor.isDestroyed) editor.view.focus()
          }}
        >
          {styles.map(({ label, icon: Icon, active, run }) => (
            <DropdownMenuItem key={label} onSelect={run}>
              <Icon />
              {label}
              {active && <Check className="ml-auto" />}
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator className="format-compact" />
          {!active.code &&
            actions
              .filter((action) => action.wide)
              .map(({ label, icon: Icon, active, run }) => (
                <DropdownMenuItem
                  key={label}
                  className="format-compact"
                  onSelect={run}
                >
                  <Icon />
                  {label}
                  {active && <Check className="ml-auto" />}
                </DropdownMenuItem>
              ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <span className="format-divider" />
      {active.code ? (
        <SyntaxInput
          value={active.language ?? ''}
          change={(language) =>
            editor.commands.updateAttributes('codeBlock', { language })
          }
        />
      ) : (
        <>
          {actions.map(
            ({ label, icon: Icon, active, shortcut, wide, divider, run }) => (
              <Fragment key={label}>
                {divider && <span className="format-divider format-wide" />}
                <IconButton
                  label={label}
                  shortcut={shortcut}
                  className={wide ? 'format-wide' : undefined}
                  aria-pressed={active}
                  onClick={run}
                >
                  <Icon />
                </IconButton>
              </Fragment>
            ),
          )}
          <span className="format-divider" />
          <IconButton
            label={t('Insert image, video or audio', 'Вставить изображение, видео или аудио')}
            onClick={image}
          >
            <ImagePlus />
          </IconButton>
          <IconButton
            label={t('Link a card', 'Ссылка на карточку')}
            onClick={link}
          >
            <Link2 />
          </IconButton>
        </>
      )}
      <div className="format-history">
        <IconButton
          label={t('Undo', 'Отменить')}
          shortcut="⌘ Z"
          disabled={!active.undo}
          onClick={() => editor.chain().focus().undo().run()}
        >
          <Undo2 />
        </IconButton>
        <IconButton
          label={t('Redo', 'Повторить')}
          shortcut="⇧ ⌘ Z"
          disabled={!active.redo}
          onClick={() => editor.chain().focus().redo().run()}
        >
          <Redo2 />
        </IconButton>
      </div>
    </div>
  )
}

type Props = {
  editor: Editor
  workspaceId: string
  itemId: string
}

export function RichText({ editor, workspaceId, itemId }: Props) {
  const t = useText()
  const [linking, setLinking] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const empty = useEditorState({
    editor,
    selector: ({ editor }) => editor.isEmpty,
  })

  // Focus synchronously once EditorContent attaches ProseMirror to the DOM.
  // TipTap's built-in autofocus uses setTimeout + rAF, which can fire after
  // the user (or a test) has already focused the title input and steal input.
  useLayoutEffect(() => {
    if (!editor.isEditable || editor.isDestroyed || !editor.view.dom.isConnected) {
      return
    }

    const active = document.activeElement
    const sheet =
      active instanceof Element ? active.closest('.item-sheet') : null

    if (sheet && active !== sheet) return

    editor.commands.setTextSelection(0)
    editor.view.focus()
  }, [editor])

  async function pickMedia(file: File) {
    try {
      const uploaded = await uploadFile(workspaceId, file)

      if (!/^(image|audio|video)\//.test(uploaded.type)) {
        warn(t('Unsupported media format.', 'Формат медиафайла не поддерживается.'))

        return
      }

      editor
        .chain()
        .focus()
        .insertContent({
          type: DocumentImage.name,
          attrs: {
            assetId: uploaded.id,
            assetType: uploaded.type,
            alt: file.name,
          },
        })
        .run()
    } catch (error) {
      if (error instanceof Error && error.message === 'upload') {
        warn(t('Choose a file up to 64 MB.', 'Выберите файл до 64 МБ.'))
      } else {
        report(error)
      }
    }
  }

  return (
    <>
      {editor.isEditable && (
        <>
          <FormatBar
            editor={editor}
            link={() => setLinking(true)}
            image={() => fileInput.current?.click()}
          />
          <input
            ref={fileInput}
            type="file"
            accept="image/*,video/*,audio/*"
            hidden
            onChange={(event) => {
              const file = event.currentTarget.files?.[0]

              event.currentTarget.value = ''

              if (file) void pickMedia(file)
            }}
          />
        </>
      )}
      <div className="document-body">
        <DocumentMarkers editor={editor} />
        <EditorContent
          editor={editor}
          className="document-text"
          data-empty={empty}
        />
      </div>
      {linking && (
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
    </>
  )
}
