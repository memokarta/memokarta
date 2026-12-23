import { lazy, Suspense, useState } from 'react'
import {
  NodeViewContent,
  NodeViewWrapper,
  type NodeViewProps,
} from '@tiptap/react'
import { Eye } from 'lucide-react'
import { Shimmer } from '@/components/Shimmer'
import { Button } from '@/components/ui/button'
import { useText } from '@/lib/locale'
import { parseDiffLanguage } from './fences'

const TextComparison = lazy(() => import('./TextComparison'))

export function DocumentCodeBlock({ node, editor, getPos }: NodeViewProps) {
  const t = useText()
  const rawLanguage = (node.attrs.language as string | null) ?? ''
  const { isDiff, language } = parseDiffLanguage(rawLanguage)
  const [editing, setEditing] = useState(
    () => editor.isEditable && (!isDiff || !node.textContent),
  )

  if (!isDiff) {
    return (
      <NodeViewWrapper as="pre">
        <NodeViewContent<'code'> as="code" />
      </NodeViewWrapper>
    )
  }

  const isEditing = editor.isEditable && editing

  function startEditing() {
    setEditing(true)
    requestAnimationFrame(() => {
      const pos = getPos()

      if (typeof pos === 'number' && !editor.isDestroyed) {
        editor.chain().focus().setTextSelection(pos + 1).run()
      }
    })
  }

  return (
    <NodeViewWrapper className="doc-diff-block">
      {isEditing ? (
        <div className="doc-diff-bar" contentEditable={false}>
          <span>{language ? `diff · ${language}` : 'diff'}</span>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => setEditing(false)}
          >
            <Eye />
            {t('Preview', 'Просмотр')}
          </Button>
        </div>
      ) : (
        <div contentEditable={false}>
          <Suspense fallback={<Shimmer className="h-44 w-full" />}>
            <TextComparison
              raw={node.textContent}
              language={language}
              onEdit={editor.isEditable ? startEditing : undefined}
            />
          </Suspense>
        </div>
      )}
      <pre hidden={!isEditing}>
        <NodeViewContent<'code'> as="code" />
      </pre>
    </NodeViewWrapper>
  )
}
