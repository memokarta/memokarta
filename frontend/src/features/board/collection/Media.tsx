import { useMemo, useState } from 'react'
import { base64Encode } from '@bufbuild/protobuf/wire'
import { Play } from 'lucide-react'
import { AssetImage } from '@/components/AssetImage'
import { Modal } from '@/components/kit'
import { Button } from '@/components/ui/button'
import { fileUrl } from '@/lib/api'
import { useText } from '@/lib/locale'
import { warn } from '@/lib/notice'
import type { CardNode } from '../Card'
import { title } from '../model'
import { mediaKind } from './group'

export function Media({ data }: { data: CardNode['data'] }) {
  const { item, preview, share } = data
  const t = useText()
  const label = title(item, t)
  const src = fileUrl(item.assetId, share)
  const video = mediaKind(item) === 'video'
  const [hover, setHover] = useState(false)
  const [show, setShow] = useState(false)
  const poster = useMemo(
    () => preview && 'data:image/jpeg;base64,' + base64Encode(preview),
    [preview],
  )

  function failed() {
    warn(t('Could not play this video.', 'Не удалось воспроизвести видео.'))
  }

  return (
    <>
      <figure
        onPointerEnter={() => {
          if (video && !matchMedia('(prefers-reduced-motion: reduce)').matches)
            setHover(true)
        }}
        onPointerLeave={() => setHover(false)}
        onDoubleClick={(event) => {
          event.stopPropagation()
          setShow(true)
        }}
      >
        {(!video || poster) && (
          <AssetImage src={poster ?? src} alt={label} draggable={false} />
        )}
        {video && (
          <>
            {(!poster || hover) && (
              <video
                src={src}
                muted
                playsInline
                loop
                preload="metadata"
                autoPlay={hover}
                key={String(hover)}
                onError={failed}
              />
            )}
            <Play className="cloud-play" fill="currentColor" />
          </>
        )}
        <figcaption className="truncate">{label}</figcaption>
      </figure>
      {show && (
        <Modal
          title={label}
          close={() => setShow(false)}
          className="cloud-preview"
        >
          {video ? (
            <video src={src} controls playsInline autoPlay onError={failed} />
          ) : (
            <AssetImage src={src} alt={label} />
          )}
          <Button
            variant="outline"
            onClick={() => {
              setShow(false)
              data.inspect(item)
            }}
          >
            {t('Open card', 'Открыть карточку')}
          </Button>
        </Modal>
      )}
    </>
  )
}
