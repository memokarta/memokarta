import { create } from '@bufbuild/protobuf'
import { useState } from 'react'
import { ItemSchema, type Item } from '@/gen/mind/v1/board_pb'
import { uploadFile } from '@/lib/api'
import { useText } from '@/lib/locale'
import { report, warn } from '@/lib/notice'

export const mediaFiles =
  'image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm'

export function useMediaUpload(
  workspaceId: string,
  add: (items: Item[]) => Promise<void>,
) {
  const t = useText()
  const [pending, setPending] = useState(false)

  async function upload(files: FileList) {
    const batch = Array.from(files)

    if (!batch.length || pending) return

    if (
      batch.length > 100 ||
      batch.some(
        (file) =>
          !file.size ||
          file.size > 16 * 1024 * 1024 ||
          !mediaFiles.split(',').includes(file.type),
      )
    ) {
      warn(
        t(
          'Choose up to 100 images or MP4/WebM videos, 16 MB each at most.',
          'Выберите до 100 изображений или видео MP4/WebM, до 16 МБ каждое.',
        ),
      )

      return
    }

    const unattached: string[] = []

    setPending(true)

    try {
      const entries = []

      for (const file of batch) {
        const asset = await uploadFile(workspaceId, file)
        const video = asset.type.startsWith('video/')

        unattached.push(asset.id)

        if (!video && !asset.type.startsWith('image/')) {
          warn(
            t('Unsupported media format.', 'Формат файла не поддерживается.'),
          )

          return
        }

        entries.push({
          id: crypto.randomUUID(),
          kind: video ? 'file' : 'image',
          assetId: asset.id,
          content: {
            title: asset.name,
            color: 'paper',
            properties: video ? { mediaType: asset.type } : undefined,
          },
        })
      }

      await add(entries.map((entry) => create(ItemSchema, entry)))
      unattached.length = 0
    } catch (error) {
      report(error)
    } finally {
      if (unattached.length) {
        try {
          const response = await fetch('/files/' + workspaceId + '/discard', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(unattached),
          })

          if (!response.ok) report(response)
        } catch (error) {
          report(error)
        }
      }

      setPending(false)
    }
  }

  return { upload, pending }
}
