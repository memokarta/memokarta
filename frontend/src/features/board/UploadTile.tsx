import { useRef, useState } from 'react'
import type { Node as FlowNode, NodeProps } from '@xyflow/react'
import { ImagePlus, X } from 'lucide-react'
import { Shimmer } from '@/components/Shimmer'
import { useText } from '@/lib/locale'

export type UploadNode = FlowNode<
  {
    busy: boolean
    attach: (files: File[]) => void
    remove: () => void
  },
  'upload'
>

export function UploadTile({ data }: NodeProps<UploadNode>) {
  const { busy, attach, remove } = data
  const t = useText()
  const input = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)

  return (
    <div
      className="upload-tile"
      data-over={over}
      aria-busy={busy}
      onPaste={(event) => {
        const files = Array.from(event.clipboardData.files)

        if (!files.length) return

        event.stopPropagation()
        event.preventDefault()

        if (!busy) attach(files)
      }}
      onDragOver={(event) => {
        event.preventDefault()
        event.stopPropagation()

        if (!busy) setOver(true)
      }}
      onDragLeave={(event) => {
        if (
          !(event.relatedTarget instanceof Node) ||
          !event.currentTarget.contains(event.relatedTarget)
        ) {
          setOver(false)
        }
      }}
      onDrop={(event) => {
        event.preventDefault()
        event.stopPropagation()
        setOver(false)

        if (!busy) attach(Array.from(event.dataTransfer.files))
      }}
      onKeyDown={(event) => {
        event.stopPropagation()

        if (!busy && (event.key === 'Escape' || event.key === 'Delete')) {
          event.preventDefault()
          remove()
        }
      }}
    >
      <input
        ref={input}
        type="file"
        hidden
        multiple
        onChange={(event) => {
          attach(Array.from(event.target.files || []))
          event.target.value = ''
        }}
      />
      {busy ? (
        <div className="upload-preview">
          <Shimmer className="h-full w-full" />
          <Shimmer className="h-4 w-1/2 shrink-0" />
        </div>
      ) : (
        <>
          <button
            className="upload-target"
            type="button"
            aria-label={t('Choose a file', 'Выбрать файл')}
            onClick={() => input.current?.click()}
          >
            <ImagePlus size={27} strokeWidth={1.6} />
            <strong>{t('Choose a file', 'Выбрать файл')}</strong>
            <small>
              {t('or drop files here', 'или перетащите файлы сюда')}
            </small>
          </button>
          <button
            type="button"
            aria-label={t('Remove upload tile', 'Убрать область загрузки')}
            className="remove-upload nodrag"
            onClick={remove}
          >
            <X size={15} />
          </button>
        </>
      )}
    </div>
  )
}
