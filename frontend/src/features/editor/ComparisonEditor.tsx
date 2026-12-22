import { useState } from 'react'
import { create } from '@bufbuild/protobuf'
import { ChevronRight, FileDiff, Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { TextDiffSchema, type TextDiff } from '@/gen/mind/v1/board_pb'
import { useText } from '@/lib/locale'
import { SyntaxInput } from './SyntaxInput'

export function ComparisonEditor({
  value,
  change,
}: {
  value?: TextDiff
  change: (next: TextDiff) => void
}) {
  const t = useText()
  const [expanded, expand] = useState(false)
  const [present, show] = useState(Boolean(value))

  if (!present || !value) {
    return (
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => {
          change(create(TextDiffSchema, { language: 'text' }))
          show(true)
          expand(true)
        }}
      >
        <Plus />
        {t('Add text comparison', 'Добавить сравнение текста')}
      </Button>
    )
  }

  return (
    <div className="comparison-editor">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        aria-expanded={expanded}
        onClick={() => expand(!expanded)}
      >
        <FileDiff />
        {t('Edit comparison', 'Изменить сравнение')}
        <ChevronRight className={expanded ? 'rotate-90' : ''} />
      </Button>
      {expanded && (
        <>
          <div className="row">
            <input
              aria-label={t('Comparison title', 'Название сравнения')}
              placeholder={t('Comparison title', 'Название сравнения')}
              value={value.title}
              onChange={(event) => change({ ...value, title: event.target.value })}
            />
            <SyntaxInput
              value={value.language}
              change={(language) => change({ ...value, language })}
            />
          </div>
          <div className="comparison-inputs">
            {(['before', 'after'] as const).map((side) => {
              const name = side === 'before' ? t('Before', 'Было') : t('After', 'Стало')
              const label = side === 'before' ? 'beforeLabel' : 'afterLabel'

              return (
                <div className="stack gap-2" key={side}>
                  <input
                    value={value[label]}
                    placeholder={name}
                    aria-label={name + ' · ' + t('Label', 'Подпись')}
                    onChange={(event) => change({ ...value, [label]: event.target.value })}
                  />
                  <textarea
                    rows={6}
                    spellCheck={false}
                    aria-label={name}
                    value={value[side]}
                    onChange={(event) => change({ ...value, [side]: event.target.value })}
                  />
                </div>
              )
            })}
          </div>
          <div className="between flex-wrap">
            <input
              className="min-w-0 flex-1"
              aria-label={t('Comparison badge', 'Метка сравнения')}
              placeholder={t('Optional badge', 'Метка по желанию')}
              maxLength={128}
              value={value.badge}
              onChange={(event) => change({ ...value, badge: event.target.value })}
            />
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                change(create(TextDiffSchema))
                show(false)
                expand(false)
              }}
            >
              <Trash2 />
              {t('Remove comparison', 'Убрать сравнение')}
            </Button>
          </div>
        </>
      )}
    </div>
  )
}
