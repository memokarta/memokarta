import { useState } from 'react'
import type { Item } from '@/gen/mind/v1/board_pb'
import { fileUrl } from '@/lib/api'
import { useText } from '@/lib/locale'
import { mediaKind } from '@/lib/media'
import { warn } from '@/lib/notice'

type Props = {
  item: Item
  share?: string
}

export function AssetMedia({ item, share }: Props) {
  const kind = mediaKind(item)

  if (!kind) return null

  const src = fileUrl(item.assetId, share)

  return (
    <MediaPlayer
      key={src}
      kind={kind}
      src={src}
      label={item.content?.title}
    />
  )
}

export function MediaPlayer({
  kind: Element,
  src,
  label,
}: {
  kind: 'audio' | 'video'
  src: string
  label?: string
}) {
  const t = useText()
  const [failed, setFailed] = useState(false)
  const [ready, setReady] = useState(false)

  if (failed) {
    return (
      <a
        className="nodrag truncate underline"
        href={src}
        download={label || true}
        onClick={(event) => event.stopPropagation()}
      >
        {t('Download file', 'Скачать файл')}
      </a>
    )
  }

  return (
    <Element
      className={'nodrag nopan nowheel w-full max-h-[65dvh]' + (ready ? '' : ' shimmer')}
      aria-label={label || t('Media player', 'Медиаплеер')}
      aria-busy={!ready}
      controls
      playsInline
      preload="metadata"
      src={src}
      onLoadedMetadata={() => setReady(true)}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
      onError={() => {
        setFailed(true)
        warn(
          t(
            'Cannot play this file. You can still download it.',
            'Не удалось воспроизвести файл. Его можно скачать.',
          ),
        )
      }}
    />
  )
}
