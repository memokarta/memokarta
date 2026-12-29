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

export function mediaSize(type: string) {
  if (type.startsWith('video/')) return { width: 480, height: 310 }
  if (type.startsWith('audio/')) return { width: 340, height: 108 }
}
