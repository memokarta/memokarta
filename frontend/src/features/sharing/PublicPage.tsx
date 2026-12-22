import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate, useParams } from 'react-router'
import { ArrowUpRight, Eye } from 'lucide-react'
import { Canvas } from '@/features/board/Canvas'
import type { Item } from '@/gen/mind/v1/board_pb'
import { Mark, Loading, Modal } from '@/components/kit'
import { title } from '@/features/board/model'
import { LanguageSwitch, useText } from '@/lib/locale'
import { ThemeSwitch } from '@/app/ThemeSwitch'
import { boardApi, fileUrl } from '@/lib/api'

export function PublicPage() {
  const { token, id } = useParams()
  const t = useText()
  const navigate = useNavigate()
  const [preview, setPreview] = useState<Item>()
  const { data, error } = useQuery({
    queryKey: ['public', token, id],
    queryFn: () => boardApi.readShare({ token, id }),
    staleTime: 0,
    refetchInterval: 30_000,
  })

  function open(item: Item) {
    if (item.kind === 'document' || item.kind === 'board') {
      navigate('/share/' + token + '/' + item.id)
    } else {
      setPreview(item)
    }
  }

  if (error)
    return (
      <div className="centered">
        <Mark />
        {t('This link is no longer available.', 'Ссылка больше недоступна.')}
      </div>
    )
  if (!data) return <Loading />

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
      {preview && (
        <Modal title={title(preview, t)} close={() => setPreview(undefined)}>
          {preview.kind === 'image' && (
            <img
              className="max-h-[65dvh] mx-auto"
              src={fileUrl(preview.assetId, token)}
              alt={title(preview, t)}
            />
          )}
          <p className="whitespace-pre-wrap">{preview.content!.text}</p>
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
