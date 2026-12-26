import { randomUUID } from 'node:crypto'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { clipEnd, handles, sourceTime, timeBetween } from '../shared/timeline.ts'
import type { Key, MediaClip, Project } from '../shared/types.ts'
import { ffmpeg } from './ffmpeg.ts'
import { derivedFile, getMedia } from './media.ts'
import { paths } from './paths.ts'
import { stretch } from './stretch.ts'

const RATE = 48000
const num = (v: number) => String(Number(v.toFixed(6)))

/** atempo takes 0.5..100, so slower speeds need several filters in a row. */
export function tempo(speed: number): string[] {
  const parts: string[] = []
  while (speed < 0.5) {
    parts.push('atempo=0.5')
    speed /= 0.5
  }
  if (Math.abs(speed - 1) > 1e-6) parts.push(`atempo=${num(speed)}`)
  return parts
}

/** A clip with the seconds it sounds before its start and after its end during transitions. */
export interface Sound {
  clip: MediaClip
  before: number
  after: number
}

/** Clips that make sound, from the tracks that are not muted. */
export function audibleClips(project: Project): Sound[] {
  return project.tracks.filter(t => !t.muted).flatMap(track => track.clips
    .filter((c): c is MediaClip => c.type === 'media' && c.kind !== 'image' && (c.volume > 0 || !!c.keys?.volume) && !!getMedia(c.mediaId)?.hasAudio)
    .map(clip => ({ clip, ...handles(track, clip) })))
}

/** Volume keys as an FFmpeg expression. `shift` is the filter time of the clip start. */
export function volumeExpression(keys: Key[], shift: number) {
  const at = (k: Key) => num(k.t + shift)
  const parts = [`lt(t,${at(keys[0])})*${num(keys[0].v)}`, `gte(t,${at(keys.at(-1)!)})*${num(keys.at(-1)!.v)}`]
  for (let i = 1; i < keys.length; i++) {
    const [a, b] = [keys[i - 1], keys[i]]
    const u = `((t-${at(a)})/${num(b.t - a.t)})`
    const share = { hold: '0', linear: u, smooth: `${u}*${u}*(3-2*${u})` }[a.ease]
    parts.push(`gte(t,${at(a)})*lt(t,${at(b)})*(${num(a.v)}+${num(b.v - a.v)}*${share})`)
  }
  return parts.join('+')
}

/** Mixes the clips into one file that lasts exactly `total` seconds. */
export async function renderAudio(sounds: Sound[], total: number, output: string, codec: string[], onTime?: (t: number) => void) {
  const inputs: string[] = []
  const graph: string[] = []
  const temporary: string[] = []
  const labels: string[] = []
  try {
    for (const { clip, before, after } of sounds) {
      const media = getMedia(clip.mediaId)!
      const file = join(media.id, clip.voice && media.derived?.[clip.voice]?.status === 'ready' ? derivedFile(media, clip.voice) : media.file)
      // The clip sounds from `from` to `to`. The file may be shorter than a transition asks for: then there is silence.
      const from = clip.start - before
      const to = clipEnd(clip) + after
      const first = Math.max(0, sourceTime(clip, from))
      const last = Math.min(media.duration, sourceTime(clip, to))
      if (last - first < 0.001) continue
      const silence = Math.max(0, clip.start + timeBetween(clip, clip.offset, first) - from)
      const length = to - from - silence
      const chain = [`aresample=${RATE}:async=1:first_pts=0`, 'aformat=sample_fmts=fltp:channel_layouts=stereo']
      const piece = ['-ss', num(first), '-t', num(last - first), '-i', file]
      if (clip.curve?.length) {
        const name = join(paths.temp, `${randomUUID()}`)
        temporary.push(`${name}.in`, `${name}.out`)
        await ffmpeg([...piece, '-vn', '-af', chain.join(','), '-ac', '2', '-ar', String(RATE), '-f', 'f32le', `${name}.in`], { cwd: paths.media })
        const raw = await readFile(`${name}.in`)
        const samples = new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength >> 2)
        const stretched = await stretch(samples, Math.round(length * RATE), n => (sourceTime(clip, from + silence + n / RATE) - first) * RATE)
        await writeFile(`${name}.out`, new Uint8Array(stretched.buffer))
        inputs.push('-f', 'f32le', '-ar', String(RATE), '-ac', '2', '-i', `${name}.out`)
      } else {
        inputs.push(...piece)
        chain.push(...tempo(clip.speed))
      }
      chain.push(`atrim=0:${num(length)}`)
      if (silence > 0) chain.push(`adelay=${Math.round(silence * RATE)}S:all=1`)
      const keys = clip.keys?.volume
      if (keys?.length) chain.push('asetnsamples=n=256:p=0', `volume='${volumeExpression(keys, before)}':eval=frame`)
      else chain.push(`volume=${num(clip.volume)}`)
      // Equal power curves, so the loudness stays even through a transition.
      if (before > 0) chain.push(`afade=t=in:st=0:d=${num(before * 2)}:curve=qsin`)
      else if (clip.fadeIn > 0) chain.push(`afade=t=in:st=0:d=${num(clip.fadeIn)}`)
      if (after > 0) chain.push(`afade=t=out:st=${num(to - from - after * 2)}:d=${num(after * 2)}:curve=qsin`)
      else if (clip.fadeOut > 0) chain.push(`afade=t=out:st=${num(to - from - clip.fadeOut)}:d=${num(clip.fadeOut)}`)
      chain.push(`adelay=${Math.round(from * RATE)}S:all=1`)
      const n = labels.length
      labels.push(`[a${n}]`)
      graph.push(`[${n}:a:0]${chain.join(',')}[a${n}]`)
    }
    if (labels.length) graph.push(`${labels.join('')}amix=inputs=${labels.length}:normalize=0:dropout_transition=0,alimiter=limit=0.97:level=0:latency=1,apad[out]`)
    else graph.push(`anullsrc=r=${RATE}:cl=stereo[out]`)
    await ffmpeg([...inputs, '-filter_complex', graph.join(';'), '-map', '[out]', '-t', num(total), ...codec, output], { cwd: paths.media, onTime })
  } finally {
    await Promise.all(temporary.map(f => rm(f, { force: true, maxRetries: 5 })))
  }
}
