import type { Derived, Media, MediaClip } from '../shared/types.ts'
import { mediaUrl } from './api.ts'

const ready = (media: Media | undefined, kind: Derived) => media?.derived?.[kind]?.status === 'ready'

/** Processed versions the clip asks for. */
export const wantedParts = (clip: MediaClip): Derived[] => [...(clip.cutout ? ['cutout' as const] : []), ...(clip.voice ? [clip.voice] : []), ...(clip.steady !== undefined ? ['motion' as const] : [])]
/** The clip asks for a version that is still being made. */
export const isWaiting = (clip: MediaClip, media: Media | undefined) => wantedParts(clip).some(kind => media?.derived?.[kind]?.status === 'processing')

/** File with the picture of the clip. Until the cutout is made, the original is shown. */
export const hasCutout = (clip: MediaClip, media: Media | undefined) => !!clip.cutout && ready(media, 'cutout')
export const pictureUrl = (clip: MediaClip, media: Media | undefined) => mediaUrl(clip.mediaId, hasCutout(clip, media) ? 'cutout' : 'file')

/** The same sound cut into pieces, see engine/sound.ts. */
export const soundPieces = (clip: MediaClip, media: Media | undefined) => `/api/media/${clip.mediaId}/sound/${clip.voice && ready(media, clip.voice) ? clip.voice : 'file'}`

/** File with the sound of the clip. */
export const soundUrl = (clip: MediaClip, media: Media | undefined) => mediaUrl(clip.mediaId, clip.voice && ready(media, clip.voice) ? clip.voice : 'file')
