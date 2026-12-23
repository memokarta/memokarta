import { useState, type ComponentProps } from 'react'
import { RefreshCw } from 'lucide-react'
import { useText } from '@/lib/locale'
import { warn } from '@/lib/notice'

// Remember successfully loaded asset URLs so virtualized cards entering the
// viewport again do not flash a loading shimmer over a cached image.
const loadedAssets = new Set<string>()
const MAX_CACHED_URLS = 1000

function rememberLoaded(src?: string) {
  if (!src) return
  if (loadedAssets.size >= MAX_CACHED_URLS && !loadedAssets.has(src)) {
    const oldest = loadedAssets.values().next().value

    if (oldest) loadedAssets.delete(oldest)
  }

  loadedAssets.add(src)
}

export function AssetImage({
  className = '',
  loading = 'lazy',
  decoding = 'async',
  src,
  ...props
}: ComponentProps<'img'>) {
  const t = useText()
  const [state, setState] = useState<'pending' | 'ready' | 'error'>(() =>
    src && loadedAssets.has(src) ? 'ready' : 'pending',
  )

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
      src={src}
      loading={loading}
      decoding={decoding}
      className={className + (state === 'pending' ? ' shimmer' : '')}
      aria-busy={state === 'pending'}
      onLoad={() => {
        rememberLoaded(src)
        setState('ready')
      }}
      onError={() => {
        if (src) loadedAssets.delete(src)
        setState('error')
        warn(
          t('Could not display the image.', 'Не удалось показать изображение.'),
        )
      }}
    />
  )
}
