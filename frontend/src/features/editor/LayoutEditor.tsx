import { useText } from '@/lib/locale'
import type { Item } from '@/gen/mind/v1/board_pb'
import { layoutOptions } from '../board/blocks'
import { sourceIcons } from '../board/Sources'
import { TargetPicker } from './TargetPicker'

type Settings = {
  properties: Record<string, string>
  change: (patch: Record<string, string>) => void
}

export function LayoutEditor({
  item,
  workspaceId,
  properties,
  change,
}: Settings & {
  item: Item
  workspaceId: string
}) {
  const t = useText()
  const choices = layoutOptions(item.kind)

  if (!choices.length) return null

  const { display, item_id, board_id, link_url, link_label } = properties
  const labels: Record<string, string> = {
    compact: t('Compact', 'Компактно'),
    summary: t('Summary', 'Сводка'),
    cover: t('Cover', 'Обложка'),
    preview: t('Preview', 'Превью'),
    destination: t('Button', 'Кнопка'),
  }
  const position = properties.image_position || '0%'

  return (
    <fieldset className="card-layout">
      <legend>{t('Card layout', 'Вид карточки')}</legend>
      <div className="layout-choices">
        {['', ...choices].map((choice) => (
          <button
            type="button"
            key={choice}
            aria-pressed={(display || '') === choice}
            onClick={() => change({ display: choice })}
          >
            {labels[choice] || t('Standard', 'Обычный')}
          </button>
        ))}
      </div>
      {display === 'summary' && (
        <label className="field">
          {t('Summary on canvas', 'Краткий текст на холсте')}
          <textarea
            rows={2}
            placeholder={t('Use the start of the document', 'Начало документа')}
            value={properties.summary || ''}
            onChange={(event) => change({ summary: event.target.value })}
          />
        </label>
      )}
      {(display === 'cover' || display === 'preview') && (
        <label className="layout-crop">
          {t('Image position', 'Положение изображения')}
          <input
            type="range"
            min={0}
            max={100}
            value={parseInt(position) || 0}
            onChange={(event) =>
              change({ image_position: event.target.value + '%' })
            }
          />
          <span>{position}</span>
        </label>
      )}
      {(display === 'destination' || display === 'preview') && (
        <TargetPicker
          workspaceId={workspaceId}
          exclude={item.id}
          label={t('Open a card or board', 'Открыть карточку или доску')}
          value={board_id || item_id}
          change={(entry) =>
            change({
              board_id: entry?.kind === 'board' ? entry.id : '',
              item_id: entry && entry.kind !== 'board' ? entry.id : '',
              link_url: '',
            })
          }
        />
      )}
      {display === 'preview' && (
        <div className="row">
          {!item_id && !board_id && (
            <input
              type="url"
              value={link_url || ''}
              aria-label={t('Link below image', 'Ссылка под изображением')}
              placeholder="https://"
              onChange={(event) => change({ link_url: event.target.value })}
            />
          )}
          <input
            value={link_label || ''}
            aria-label={t('Link label', 'Подпись ссылки')}
            placeholder={t('Link label', 'Подпись ссылки')}
            onChange={(event) => change({ link_label: event.target.value })}
          />
        </div>
      )}
      {display === 'destination' && (
        <label className="row">
          <input
            type="checkbox"
            checked={properties.active === 'true'}
            onChange={(event) =>
              change({ active: event.target.checked ? 'true' : '' })
            }
          />
          {t('Highlight this button', 'Выделить кнопку')}
        </label>
      )}
    </fieldset>
  )
}

export function SourceEditor({ properties, change }: Settings) {
  const t = useText()
  const labels = {
    link: t('Link', 'Ссылка'),
    file: t('File', 'Файл'),
    globe: t('Globe', 'Глобус'),
    code: t('Code', 'Код'),
    pen: t('Pen', 'Перо'),
  }

  return (
    <div className="row">
      <input
        aria-label={t('Source name', 'Название источника')}
        placeholder={t('Source name', 'Название источника')}
        value={properties.source_label || ''}
        onChange={(event) => change({ source_label: event.target.value })}
      />
      <div
        className="layout-choices"
        role="group"
        aria-label={t('Source icon', 'Значок источника')}
      >
        {Object.entries(sourceIcons).map(([name, Icon]) => (
          <button
            type="button"
            key={name}
            aria-label={labels[name as keyof typeof labels]}
            title={labels[name as keyof typeof labels]}
            aria-pressed={(properties.source_icon || 'link') === name}
            onClick={() => change({ source_icon: name })}
          >
            <Icon size={15} />
          </button>
        ))}
        <button
          type="button"
          aria-pressed={properties.source_icon === 'none'}
          onClick={() => change({ source_icon: 'none' })}
        >
          {t('None', 'Нет')}
        </button>
      </div>
    </div>
  )
}
