// Renders the project frame by frame, encodes it with the video encoder of the browser and streams it to the server,
// which adds the sound. The frames do not depend on playback speed, so nothing is dropped.
import { ALL_FORMATS, CanvasSink, CanvasSource, Input, Mp4OutputFormat, Output, StreamTarget, UrlSource, canEncodeVideo, type WrappedCanvas } from 'mediabunny'
import { frameSize, isShown, projectDuration, sourceTime } from '../../shared/timeline.ts'
import type { Media, MediaClip, Project, TextClip } from '../../shared/types.ts'
import { api } from '../api.ts'
import { loadFonts } from '../fonts.ts'
import { loadLuts } from '../luts.ts'
import { hasCutout, pictureUrl } from '../parts.ts'
import { drawFrame, visibleClips, type Source } from './compositor.ts'
import { loadMotion } from './steady.ts'
import { tr } from '../lang.ts'

export type Codec = 'avc' | 'hevc'
export type Quality = 'small' | 'good' | 'best'
export interface ExportOptions {
  shortSide: number
  fps: number
  quality: Quality
  codec: Codec
}

const BITS: Record<Quality, number> = { small: 0.06, good: 0.11, best: 0.2 }

export function bitrate({ width, height }: { width: number; height: number }, o: ExportOptions) {
  // Large frames need fewer bits per pixel, and HEVC needs about a third less than H.264.
  const density = BITS[o.quality] * (width * height > 4_000_000 ? 0.75 : 1) * (o.codec === 'hevc' ? 0.65 : 1)
  return Math.round(width * height * o.fps * density)
}

export async function supported(project: Project, o: ExportOptions) {
  const size = frameSize(project.aspect, o.shortSide)
  return canEncodeVideo(o.codec, { ...size, bitrate: bitrate(size, o), frameRate: o.fps })
}

/** Reads the frames of one clip in order. */
class ClipReader {
  private frames: AsyncGenerator<WrappedCanvas | null, void, unknown>
  private input: Input
  private last: WrappedCanvas | null = null

  private constructor(input: Input, frames: AsyncGenerator<WrappedCanvas | null, void, unknown>) {
    this.input = input
    this.frames = frames
  }

  static async open(clip: MediaClip, media: Media | undefined, times: number[]) {
    const input = new Input({ source: new UrlSource(new URL(pictureUrl(clip, media), location.href)), formats: ALL_FORMATS })
    const track = await input.getPrimaryVideoTrack()
    if (!track) throw new Error(tr('В файле нет видеодорожки'))
    if (!(await track.canDecode())) throw new Error(tr('Браузер не может прочитать это видео'))
    const first = await track.getFirstTimestamp()
    // The small shift keeps rounding from picking the previous frame.
    const at = times.map(t => Math.max(first, sourceTime(clip, t) + 0.002))
    return new ClipReader(input, new CanvasSink(track, { poolSize: 2, alpha: hasCutout(clip, media) || !!media?.alpha }).canvasesAtTimestamps(at))
  }

  async next(): Promise<Source | null> {
    const { value } = await this.frames.next()
    if (value) this.last = value
    return this.last && { image: this.last.canvas, width: this.last.canvas.width, height: this.last.canvas.height, time: this.last.timestamp }
  }

  async close() {
    await this.frames.return()
    this.input.dispose()
  }
}

export async function exportProject(project: Project, media: Media[], o: ExportOptions, onProgress: (done: number, stage: string) => void, signal: AbortSignal) {
  const { width, height } = frameSize(project.aspect, o.shortSide)
  const total = Math.max(1, Math.round(projectDuration(project) * o.fps))
  const tracks = project.tracks.filter(t => !t.hidden)
  const clips = tracks.flatMap(t => t.clips)
  const trackOf = new Map(tracks.flatMap(t => t.clips.map(c => [c.id, t] as const)))
  await loadFonts(clips.filter((c): c is TextClip => c.type === 'text').map(c => c.style))

  const pictures = clips.filter((c): c is MediaClip => c.type === 'media')
  await Promise.all([loadMotion(pictures, media), loadLuts(pictures)])

  const mediaOf = (clip: MediaClip) => media.find(m => m.id === clip.mediaId)
  // A decoded photo takes tens of megabytes, so only the ones on the screen are kept.
  const images = new Map<string, Source>()
  const imageAt = async (url: string) => {
    let source = images.get(url)
    if (!source) {
      const img = new Image()
      img.src = url
      await img.decode()
      source = { image: img, width: img.naturalWidth, height: img.naturalHeight }
      images.set(url, source)
    }
    return source
  }

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { alpha: false })!

  const { id } = await api.startExport()
  const readers = new Map<string, ClipReader>()
  let position = 0
  const target = new StreamTarget(new WritableStream({
    async write(chunk) {
      if (chunk.position !== position) throw new Error('Unexpected write position')
      position += chunk.data.byteLength
      await api.exportChunk(id, chunk.data)
    },
  }), { chunked: true, chunkSize: 8 * 1024 * 1024 })
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'fragmented' }), target })

  try {
    const source = new CanvasSource(canvas, {
      codec: o.codec, bitrate: bitrate({ width, height }, o), keyFrameInterval: 2, latencyMode: 'quality', bitrateMode: 'variable',
    })
    output.addVideoTrack(source, { frameRate: o.fps })
    await output.start()

    const current = new Map<string, Source | null>()
    for (let i = 0; i < total; i++) {
      signal.throwIfAborted()
      const t = i / o.fps
      current.clear()
      const shown = new Set<string>()
      for (const clip of visibleClips(project, t)) {
        if (clip.type !== 'media') continue
        if (clip.kind === 'image') {
          const url = pictureUrl(clip, mediaOf(clip))
          shown.add(url)
          current.set(clip.id, await imageAt(url))
          continue
        }
        let reader = readers.get(clip.id)
        if (!reader) {
          const times: number[] = []
          for (let n = i; n < total && isShown(trackOf.get(clip.id)!, clip, n / o.fps); n++) times.push(n / o.fps)
          readers.set(clip.id, (reader = await ClipReader.open(clip, mediaOf(clip), times)))
        }
        current.set(clip.id, await reader.next())
      }
      drawFrame(ctx, width, height, project, t, clip => current.get(clip.id) ?? null)
      await source.add(t, 1 / o.fps)
      for (const url of images.keys()) if (!shown.has(url)) images.delete(url)
      for (const [clipId, reader] of readers) {
        if (!current.has(clipId)) {
          await reader.close()
          readers.delete(clipId)
        }
      }
      if (i % 5 === 0) onProgress((i / total) * 0.95, tr('Собираю кадры'))
    }
    await output.finalize()
    onProgress(0.96, tr('Свожу звук'))
    signal.throwIfAborted()
    const result = await api.finishExport(id, project, o.codec)
    onProgress(1, tr('Готово'))
    return { ...result, width, height }
  } catch (error) {
    if (output.state === 'started') await output.cancel().catch(() => {})
    await api.cancelExport(id).catch(() => {})
    throw error
  } finally {
    for (const reader of readers.values()) await reader.close().catch(() => {})
  }
}
