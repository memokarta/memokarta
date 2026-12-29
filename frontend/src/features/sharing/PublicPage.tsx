import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate, useParams } from 'react-router'
import { ArrowUpRight, Eye } from 'lucide-react'
import { isPreviewableMedia, playbackKind } from '@/lib/media'
import { AssetMedia, MediaPlayer } from '@/components/AssetMedia'
import { AssetImage } from '@/components/AssetImage'
import { MediaLightbox } from '@/components/MediaLightbox'
import { Canvas } from '@/features/board/Canvas'
import { CardText } from '@/features/editor/CardText'
import { hasCardMarkdown } from '@/features/editor/markdown'
import type { Item } from '@/gen/mind/v1/board_pb'
import { Mark, Modal } from '@/components/kit'
import { PageShimmer } from '@/components/Shimmer'
import { FailurePage } from '@/app/FailurePage'
import { title } from '@/features/board/model'
import { LanguageSwitch, useText } from '@/lib/locale'
import { usePageTitle } from '@/lib/title'
import { ThemeSwitch } from '@/app/ThemeSwitch'
import { boardApi, fileUrl } from '@/lib/api'

export function PublicPage() {
  const { token, id } = useParams()
  const t = useText()
  const navigate = useNavigate()
  const [previewId, setPreview] = useState<string>()
  const { data, error, refetch } = useQuery({
    queryKey: ['public', token, id],
    meta: { page: true },
    queryFn: () => boardApi.readShare({ token, id }),
    staleTime: 0,
    refetchInterval: 30_000,
    gcTime: 0,
  })
  const subject = data?.document ?? data?.board?.board

  usePageTitle(subject ? title(subject, t) : undefined)

  function open(item: Item) {
    if (item.kind === 'document' || item.kind === 'board') {
      navigate('/share/' + token + '/' + item.id)
    } else {
      setPreview(item.id)
    }
  }

  if (!data && error) {
    return <FailurePage error={error} retry={refetch} subject="share" />
  }

  if (!data) return <PageShimmer board />

  const preview = data.board?.items.find((item) => item.id === previewId)
  const previewMediaItems =
    data.board?.items.filter((item) => isPreviewableMedia(item)) ?? []
  const header = (
    <>
      <div className="float top-left">
        <Link to={'/share/' + token}>
          <Mark />
        </Link>
        <span className="truncate mx-2">
          {title(data.document ?? data.board!.board!, t)}
        </span>
      </div>
      <div className="float top-right">
        <Eye size={16} />
        <small className="hidden sm:block">
          {t('View only', 'Только просмотр')}
        </small>
        <LanguageSwitch />
        <ThemeSwitch />
      </div>
    </>
  )

  if (data.document) {
    return (
      <main className="relative min-h-dvh">
        {header}
        <article className="max-w-3xl mx-auto px-6 py-28">
          <h1 className="mb-6">{title(data.document, t)}</h1>
          <p className="whitespace-pre-wrap text-lg leading-relaxed">
            {data.document.content!.text}
          </p>
          <div className="mt-6 stack">
            {data.media.map(({ assetId, mediaType }) => {
              const kind = playbackKind(mediaType)
              const src = fileUrl(assetId, token)

              return kind ? (
                <MediaPlayer key={src} src={src} kind={kind} />
              ) : (
                <AssetImage key={src} src={src} alt="" />
              )
            })}
          </div>
        </article>
      </main>
    )
  }

  return (
    <>
      <Canvas
        board={data.board!}
        share={token}
        open={open}
        inspect={() => {}}
        search={() => {}}
      >
        {header}
      </Canvas>
      {preview && isPreviewableMedia(preview) && (
        <MediaLightbox
          items={previewMediaItems}
          activeId={preview.id}
          share={token}
          onChange={setPreview}
          onClose={() => setPreview(undefined)}
        />
      )}
      {preview && !isPreviewableMedia(preview) && (
        <Modal title={title(preview, t)} close={() => setPreview(undefined)}>
          <AssetMedia item={preview} share={token} />
          {preview.kind === 'image' && (
            <AssetImage
              className="max-h-[65dvh] mx-auto"
              src={fileUrl(preview.assetId, token)}
              alt={title(preview, t)}
            />
          )}
          {hasCardMarkdown(preview.content!.text) ? (
            <CardText value={preview.content!.text} share={token} />
          ) : (
            <p className="whitespace-pre-wrap">{preview.content!.text}</p>
          )}
          {preview.content!.url && (
            <a
              className="row text-primary"
              href={preview.content!.url}
              target="_blank"
              rel="noreferrer"
            >
              {t('Open source', 'Открыть источник')}
              <ArrowUpRight size={16} />
            </a>
          )}
          {preview.assetId && (
            <a
              href={fileUrl(preview.assetId, token)}
              download={preview.content!.title}
            >
              {t('Download', 'Скачать')}
            </a>
          )}
        </Modal>
      )}
    </>
  )
}
