import { useState, type ComponentProps } from 'react'
import { RefreshCw } from 'lucide-react'
import { useText } from '@/lib/locale'
import { warn } from '@/lib/notice'

export function AssetImage({
  className = '',
  ...props
}: ComponentProps<'img'>) {
  const t = useText()
  const [state, setState] = useState<'pending' | 'ready' | 'error'>('pending')

  if (state === 'error') {
    return (
      <button
        type="button"
        className="asset-retry nodrag"
        aria-label={t('Retry image', 'Повторить попытку')}
        onClick={() => setState('pending')}
      >
        <RefreshCw size={18} />
      </button>
    )
  }

  return (
    <img
      {...props}
      className={className + (state === 'pending' ? ' shimmer' : '')}
      aria-busy={state === 'pending'}
      onLoad={() => setState('ready')}
      onError={() => {
        setState('error')
        warn(
          t('Could not display the image.', 'Не удалось показать изображение.'),
        )
      }}
    />
  )
}
