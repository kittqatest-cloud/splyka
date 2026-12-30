import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { clipEnd, handles, sourceTime, timeBetween } from '../shared/timeline.ts'
import { duckShare, isDucked, speechTimes } from '../shared/duck.ts'
import type { Key, MediaClip, Project, Word } from '../shared/types.ts'
import { ffmpeg } from './ffmpeg.ts'
import { derivedFile, getMedia, mediaDir } from './media.ts'
import { paths } from './paths.ts'
import { stretch } from './stretch.ts'

const RATE = 48000
const LEVEL_RATE = 1000
/** Seconds of the fade on a cut. */
const EDGE = 0.008
/** Loudness that YouTube, TikTok and Instagram bring videos to. */
const LOUD = -14
const num = (v: number) => String(Number(v.toFixed(6)))

/** The preview plays sound in pieces of this many seconds, see src/engine/sound.ts. */
const PIECE = 5
const PREVIEW_RATE = 44100
/** One piece as plain samples, two channels of 16 bits. The last one is as long as the sound is. */
export async function soundPiece(file: string, n: number) {
  // Decoding begins a second earlier: the first moments after a jump into a packed file are not exact.
  const lead = n ? 1 : 0
  const chunks: Buffer[] = []
  await ffmpeg(['-ss', num(n * PIECE - lead), '-i', file, '-vn', '-t', num(PIECE + lead + 0.2), '-af',
    `aresample=${PREVIEW_RATE}:async=1:first_pts=0,atrim=start_sample=${lead * PREVIEW_RATE}:end_sample=${(lead + PIECE) * PREVIEW_RATE}`,
    '-ac', '2', '-f', 's16le', 'pipe:1'], { onData: b => chunks.push(b) })
  return Buffer.concat(chunks)
}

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
  /** The sound begins or breaks off in the middle of the file: a tiny fade keeps the cut from clicking. */
  cutIn?: boolean
  cutOut?: boolean
}

/** Clips that make sound, from the tracks that are not muted. */
export function audibleClips(project: Project): Sound[] {
  return project.tracks.filter(t => !t.muted).flatMap(track => track.clips
    .filter((c): c is MediaClip => c.type === 'media' && c.kind !== 'image' && (c.volume > 0 || !!c.keys?.volume) && !!getMedia(c.mediaId)?.hasAudio)
    .map(clip => ({
      clip, ...handles(track, clip),
      cutIn: !track.clips.some(c => c.type === 'media' && goesOn(c, clip)), cutOut: !track.clips.some(c => c.type === 'media' && goesOn(clip, c)),
    })))
}
/** The second clip continues the first one without a gap, as after a plain cut in two. */
const goesOn = (a: MediaClip, b: MediaClip) => a.mediaId === b.mediaId && a.id !== b.id && Math.abs(clipEnd(a) - b.start) < 0.002 && Math.abs(sourceTime(a, clipEnd(a)) - b.offset) < 0.005

/** When somebody speaks in the project. Needed only when some music gives way to the voice. */
export function speechOf(project: Project): [number, number][] {
  if (!isDucked(project)) return []
  const read = (id: string, name: string) => {
    const file = join(mediaDir(id), name)
    return existsSync(file) ? readFileSync(file) : undefined
  }
  return speechTimes(project, {
    peaks: id => read(id, 'peaks.bin'),
    words: id => {
      const text = read(id, 'words.json')
      const words: Word[] | undefined = text && JSON.parse(text.toString()).words
      return words?.length ? words : undefined
    },
  })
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
export async function renderAudio(sounds: Sound[], total: number, output: string, codec: string[], onTime?: (t: number) => void, speech: [number, number][] = []) {
  const inputs: string[] = []
  let used = 0
  const graph: string[] = []
  const temporary: string[] = []
  const labels: string[] = []
  try {
    for (const { clip, before, after, cutIn, cutOut } of sounds) {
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
      else if (clip.fadeIn > 0 || cutIn) chain.push(`afade=t=in:st=0:d=${num(Math.max(clip.fadeIn, EDGE))}`)
      if (after > 0) chain.push(`afade=t=out:st=${num(to - from - after * 2)}:d=${num(after * 2)}:curve=qsin`)
      else if (clip.fadeOut > 0 || cutOut) chain.push(`afade=t=out:st=${num(to - from - Math.max(clip.fadeOut, EDGE))}:d=${num(Math.max(clip.fadeOut, EDGE))}`)
      const late = `adelay=${Math.round(from * RATE)}S:all=1`
      const n = labels.length
      labels.push(`[a${n}]`)
      const input = used++
      if (clip.duck !== undefined && speech.some(([a, b]) => b > from - 1 && a < to + 1)) {
        // The level is written as a slow signal of its own and multiplied with the music.
        const name = join(paths.temp, `${randomUUID()}.level`)
        temporary.push(name)
        const level = Float32Array.from({ length: Math.ceil((to - from + 0.2) * LEVEL_RATE) }, (_, i) => 1 - (1 - clip.duck!) * duckShare(speech, from + i / LEVEL_RATE))
        await writeFile(name, new Uint8Array(level.buffer))
        inputs.push('-f', 'f32le', '-ar', String(LEVEL_RATE), '-ac', '1', '-i', name)
        graph.push(`[${used++}:a:0]aresample=${RATE},pan=stereo|c0=c0|c1=c0,aformat=sample_fmts=fltp:channel_layouts=stereo[level${n}]`, `[${input}:a:0]${chain.join(',')}[plain${n}]`, `[plain${n}][level${n}]amultiply,${late}[a${n}]`)
      } else graph.push(`[${input}:a:0]${[...chain, late].join(',')}[a${n}]`)
    }
    if (labels.length) graph.push(`${labels.join('')}amix=inputs=${labels.length}:normalize=0:dropout_transition=0,alimiter=limit=0.97:level=0:latency=1,apad[out]`)
    else graph.push(`anullsrc=r=${RATE}:cl=stereo[out]`)
    await ffmpeg([...inputs, '-filter_complex', graph.join(';'), '-map', '[out]', '-t', num(total), ...codec, output], { cwd: paths.media, onTime })
  } finally {
    await Promise.all(temporary.map(f => rm(f, { force: true, maxRetries: 5 })))
  }
}

/** Average loudness of a file as people hear it, in LUFS. */
export async function loudness(file: string) {
  let last = -Infinity
  await ffmpeg(['-i', file, '-af', 'ebur128=metadata=1,ametadata=mode=print:key=lavfi.r128.I:file=-', '-f', 'null', '-'], {
    onData: d => {
      const all = d.toString().match(/r128\.I=(-?[\d.]+)/g)
      if (all) last = Number(all.at(-1)!.slice(7))
    },
  })
  return last
}

/** The sound of the whole project. With `loud` it gets the loudness of social networks. */
export async function mixProject(project: Project, total: number, output: string, codec: string[]) {
  const sounds = audibleClips(project)
  const speech = speechOf(project)
  if (!project.loud || !sounds.length) return renderAudio(sounds, total, output, codec, undefined, speech)
  const plain = `${output}.wav`
  try {
    await renderAudio(sounds, total, plain, ['-c:a', 'pcm_f32le'], undefined, speech)
    const now = await loudness(plain)
    // Almost silent sound is not blown up to a roar.
    const gain = now > -50 ? Math.min(18, LOUD - now) : 0
    await ffmpeg(['-i', plain, '-af', `volume=${num(gain)}dB,alimiter=limit=0.84:level=0:latency=1`, ...codec, output])
  } finally {
    await rm(plain, { force: true, maxRetries: 5 })
  }
}
