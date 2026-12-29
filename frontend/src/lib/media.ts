import type { Item } from '@/gen/mind/v1/board_pb'

export function mediaKind(item: Item) {
  if (item.kind !== 'file' || !item.assetId) return

  return playbackKind(item.assetType, item.content?.title)
}

export function playbackKind(type: string, name = '') {
  if (type.startsWith('video/')) return 'video'
  if (type.startsWith('audio/')) return 'audio'
  if (type && type !== 'application/octet-stream') return

  // Older file cards and optimistic placements have no detected media type.
  if (/\.(mp4|m4v|mov|webm|ogv)$/i.test(name)) return 'video'
  if (/\.(mp3|wav|m4a|aac|ogg|oga|opus|flac)$/i.test(name)) return 'audio'
}

export function isGif(item: Item) {
  if (item.kind !== 'image' || !item.assetId) return false

  return isGifMedia(item.assetType, item.content?.title)
}

export function isGifMedia(type: string, name = '') {
  if (type === 'image/gif') return true
  if (type && type !== 'application/octet-stream') return false

  return /\.gif$/i.test(name)
}

export function isPreviewableMedia(item?: Item): boolean {
  if (!item || !item.assetId) return false
  if (item.kind === 'image') return true

  return mediaKind(item) === 'video'
}

export function mediaSize(type: string) {
  if (type.startsWith('video/')) return { width: 480, height: 310 }
  if (type.startsWith('audio/')) return { width: 340, height: 108 }
}
