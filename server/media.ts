import { createHash, randomUUID } from 'node:crypto'
import { constants, createWriteStream, existsSync, readdirSync, readFileSync } from 'node:fs'
import { copyFile, link, mkdir, open, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import type { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { Derived, ImportResult, Media } from '../shared/types.ts'
import { ffmpeg, ffprobe, type ProbeStream } from './ffmpeg.ts'
import { hdrKind, hdrTable } from './hdr.ts'
import { jpegSize } from './jpeg.ts'
import { paths } from './paths.ts'

export const PEAKS_PER_SECOND = 50
const IMAGE_CODECS = ['png', 'mjpeg', 'webp', 'bmp', 'gif', 'tiff', 'av1', 'hevc']
const IMAGE_EXT = /\.(png|jpe?g|webp|bmp|gif|tiff?|avif)$/i

const library = new Map<string, Media>()
export const mediaDir = (id: string) => join(paths.media, id)
export const listMedia = () => [...library.values()]
export const getMedia = (id: string) => library.get(id)

/** File name of a processed version inside the media folder. */
export const derivedFile = (m: Media, kind: Derived) => 
  kind === 'cutout' ? (m.kind === 'image' ? 'cutout.png' : 'cutout.webm') : kind === 'motion' ? 'motion.json' : `${kind}.flac`

export const saveMedia = (m: Media) => writeFile(join(mediaDir(m.id), 'media.json'), JSON.stringify(m, null, 1))

export function loadLibrary() {
  for (const id of readdirSync(paths.media)) {
    const file = join(mediaDir(id), 'media.json')
    if (!existsSync(file)) continue
    const media: Media = JSON.parse(readFileSync(file, 'utf8'))
    if (media.status === 'processing') Object.assign(media, { status: 'error', error: 'Обработка была прервана. Импортируйте файл ещё раз.' })
    for (const [kind, state] of Object.entries(media.derived ?? {})) if (state.status === 'processing') delete media.derived![kind as Derived]
    // Photos imported by earlier versions have the size of the picture lying on its side.
    if (media.kind === 'image' && /\.jpe?g$/i.test(media.file) && existsSync(join(mediaDir(id), media.file))) Object.assign(media, jpegSize(join(mediaDir(id), media.file)))
    library.set(id, media)
  }
}

/** Size plus the start, the middle and the end of the file: enough to notice the same video twice without reading it all. */
async function fingerprint(path: string) {
  const { size } = await stat(path)
  const part = 1024 * 1024
  const hash = createHash('sha256').update(String(size))
  const file = await open(path)
  try {
    for (const at of [0, Math.max(0, Math.floor(size / 2) - part / 2), Math.max(0, size - part)]) {
      const buffer = Buffer.alloc(part)
      const { bytesRead } = await file.read(buffer, 0, part, at)
      hash.update(buffer.subarray(0, bytesRead))
    }
  } finally {
    await file.close()
  }
  return hash.digest('hex')
}

/** Adds a file to the library. `put` places it at the given path and tells whether it shares bytes with the original. */
async function add(name: string, put: (target: string) => Promise<boolean>): Promise<ImportResult> {
  const id = randomUUID().slice(0, 8)
  const ext = extname(name).toLowerCase().replace(/[^.a-z0-9]/g, '') || '.bin'
  const file = 'source' + ext
  const target = join(mediaDir(id), file)
  await mkdir(mediaDir(id), { recursive: true })
  let linked: boolean
  let print: string
  try {
    linked = await put(target)
    print = await fingerprint(target)
  } catch (error) {
    await rm(mediaDir(id), { recursive: true, force: true })
    throw error
  }
  const same = listMedia().find(m => m.fingerprint === print && m.status !== 'error')
  if (same) {
    await rm(mediaDir(id), { recursive: true, force: true })
    return { media: same, existed: true, copied: 0 }
  }
  const media: Media = {
    id, name, file, kind: 'video', status: 'processing', progress: 0, linked, fingerprint: print,
    duration: 0, width: 0, height: 0, fps: 0, hasAudio: false,
  }
  library.set(id, media)
  await saveMedia(media)
  void process(media).catch(async error => {
    console.error('import failed', id, error.message)
    Object.assign(media, { status: 'error', error: 'Не удалось прочитать файл: формат не поддерживается или файл повреждён.' })
    await saveMedia(media)
  })
  return { media, existed: false, copied: linked ? 0 : (await stat(target)).size }
}

/** A file sent by the browser: it gives no path, so the bytes have to be copied. */
export const importMedia = (name: string, body: Readable) => add(name, async target => {
  await pipeline(body, createWriteStream(target))
  return false
})

/** A file on this computer. On the same drive a hard link is made: no copy, and the original stays where it is. */
export const importPath = (path: string) => add(basename(path), async target => {
  try {
    await link(path, target)
    return true
  } catch {
    await copyFile(path, target, constants.COPYFILE_FICLONE)
    return false
  }
})

/** Adds a file that the editor makes itself. It is in the library at once and fills up in the background. */
export async function makeMedia(name: string, file: string, about: Pick<Media, 'kind' | 'width' | 'height' | 'duration' | 'hasAudio' | 'alpha' | 'origin'>, make: (target: string, media: Media) => Promise<void>) {
  const id = randomUUID().slice(0, 8)
  const media: Media = { id, name, file, status: 'processing', progress: 0, fps: 0, ...about }
  await mkdir(mediaDir(id), { recursive: true })
  library.set(id, media)
  await saveMedia(media)
  // The work goes on in the temp folder, so the file can be removed from the library at any moment.
  const part = join(paths.temp, `${id}-${file}`)
  make(part, media).then(async () => {
    if (!library.has(id)) return
    await rename(part, join(mediaDir(id), file))
    await process(media)
  }).catch(async error => {
    if (!library.has(id)) return
    console.error('making a file failed', id, error.message)
    Object.assign(media, { status: 'error', error: 'Не удалось сделать файл. Подробности в журнале Splyka.' })
    await saveMedia(media)
  }).finally(() => Promise.all([part, `${part}-frames`].map(p => rm(p, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })))).catch(error => console.error(error))
  return media
}

/** Forgets a file without touching the disk. */
export const dropMedia = (id: string) => library.delete(id)

export async function removeMedia(id: string) {
  if (!library.delete(id)) return false
  await rename(mediaDir(id), join(paths.trash, `media-${id}-${Date.now()}`))
  return true
}

const ratio = (s = '0/1') => {
  const [a, b] = s.split('/').map(Number)
  return b ? a / b : 0
}

/** True when both the browser player and the exporter can decode the file as it is. */
function playable(format: string, video: ProbeStream | undefined, audio: ProbeStream | undefined) {
  if (video) {
    const container = /mp4|mov|webm|matroska/.test(format)
    const codec = !hdrKind(video.color_transfer) && ['h264', 'vp8', 'vp9', 'av1'].includes(video.codec_name) && ['yuv420p', 'yuvj420p'].includes(video.pix_fmt ?? '')
    const square = !video.sample_aspect_ratio || ['1:1', '0:1'].includes(video.sample_aspect_ratio)
    return container && codec && square && (!audio || ['aac', 'mp3', 'opus', 'vorbis', 'flac'].includes(audio.codec_name))
  }
  return /mp3|wav|ogg|flac|mp4|webm/.test(format) && ['mp3', 'aac', 'opus', 'vorbis', 'flac', 'pcm_s16le'].includes(audio?.codec_name ?? '')
}

async function process(media: Media) {
  const dir = mediaDir(media.id)
  const source = join(dir, media.file)
  const info = await ffprobe(source)
  const video = info.streams.find(s => s.codec_type === 'video' && !s.disposition?.attached_pic)
  const audio = info.streams.find(s => s.codec_type === 'audio')
  if (!video && !audio) throw new Error('No media streams')

  const rotation = Math.abs(video?.side_data_list?.find(d => d.rotation !== undefined)?.rotation ?? 0)
  const turned = rotation === 90 || rotation === 270
  media.width = (turned ? video?.height : video?.width) ?? 0
  media.height = (turned ? video?.width : video?.height) ?? 0
  media.hasAudio = !!audio

  if (video && !audio && IMAGE_EXT.test(media.name) && IMAGE_CODECS.includes(video.codec_name)) {
    media.kind = 'image'
    media.duration = 5
    if (!['png', 'mjpeg', 'webp', 'bmp', 'av1'].includes(video.codec_name)) {
      await ffmpeg(['-i', media.file, '-frames:v', '1', 'work.png'], { cwd: dir })
      media.file = 'work.png'
    }
    if (video.codec_name === 'mjpeg') Object.assign(media, jpegSize(join(dir, media.file)))
  } else {
    media.kind = video ? 'video' : 'audio'
    media.duration = Number(info.format.duration ?? video?.duration ?? audio?.duration ?? 0)
    media.fps = ratio(video?.avg_frame_rate)
    // A recording from a microphone has no length written in it.
    if (!playable(info.format.format_name, video, audio) || !(media.duration > 0)) {
      const output = video ? 'work.mp4' : 'work.m4a'
      const hdr = hdrKind(video?.color_transfer)
      if (hdr) await writeFile(join(dir, 'hdr.cube'), hdrTable(hdr))
      const colour = hdr ? ',scale=in_color_matrix=bt2020:in_range=tv,format=gbrp10le,lut3d=hdr.cube:interp=tetrahedral,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv' : ''
      const v = ['-map', '0:V:0', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '17', '-pix_fmt', 'yuv420p', '-g', '60',
        '-vf', `scale=trunc(iw*sar/2)*2:trunc(ih/2)*2,setsar=1${colour}`]
      await ffmpeg(['-i', media.file, ...(video ? v : ['-vn']), '-map', '0:a:0?', '-c:a', 'aac', '-b:a', '256k', '-movflags', '+faststart', output], {
        cwd: dir,
        onTime: t => (media.progress = Math.min(0.95, t / (media.duration || 1))),
      })
      await rm(join(dir, 'hdr.cube'), { force: true })
      // The converted file replaces our own copy of the source.
      await rm(source, { force: true })
      media.file = output
      media.linked = false
      const done = await ffprobe(join(dir, output))
      media.duration = Number(done.format.duration ?? media.duration)
      const v2 = done.streams.find(s => s.codec_type === 'video')
      if (v2) Object.assign(media, { width: v2.width, height: v2.height })
    }
    if (!(media.duration > 0)) throw new Error('Unknown duration')
    await Promise.all([video && thumbnails(media), audio && peaks(media)])
  }
  media.progress = 1
  media.status = 'ready'
  await saveMedia(media)
}

async function thumbnails(media: Media) {
  const step = Math.max(1, media.duration / 120)
  const count = Math.max(1, Math.ceil(media.duration / step))
  // Long files read key frames only: the strip does not need more.
  const fast = media.duration > 60 ? ['-skip_frame', 'nokey'] : []
  await ffmpeg([...fast, '-i', media.file, '-an', '-vf', `fps=1/${step}:start_time=0:round=up,scale=-2:72,tpad=stop=-1:stop_mode=clone,tile=${count}x1`, '-frames:v', '1', '-q:v', '5', 'thumbs.jpg'],
    { cwd: mediaDir(media.id) })
  media.thumbStep = step
  media.thumbCount = count
}

async function peaks(media: Media) {
  const rate = 8000
  const window = rate / PEAKS_PER_SECOND
  const out: number[] = []
  let rest: Buffer = Buffer.alloc(0)
  let max = 0
  let seen = 0
  await ffmpeg(['-i', media.file, '-map', '0:a:0', '-ac', '1', '-ar', String(rate), '-f', 's16le', 'pipe:1'], {
    cwd: mediaDir(media.id),
    onData: chunk => {
      const data = rest.length ? Buffer.concat([rest, chunk]) : chunk
      const usable = data.length - (data.length % 2)
      for (let i = 0; i < usable; i += 2) {
        max = Math.max(max, Math.abs(data.readInt16LE(i)))
        if (++seen === window) {
          out.push(Math.min(255, Math.round((max / 32768) * 255)))
          max = 0
          seen = 0
        }
      }
      rest = data.subarray(usable)
    },
  })
  await writeFile(join(mediaDir(media.id), 'peaks.bin'), Uint8Array.from(out))
}

const making = new Map<string, Promise<unknown>>()
/** Makes the small picture of a photo when it is asked for the first time. */
export async function smallPicture(media: Media, part: 'thumbs' | 'screen' = 'thumbs') {
  const target = join(mediaDir(media.id), `${part}.jpg`)
  if (existsSync(target)) return
  const key = `${media.id}-${part}`
  const temp = join(paths.temp, `${key}.jpg`)
  // A list needs the shorter side, the screen of a phone the longer one.
  const scale = part === 'thumbs' ? "'if(gt(a,1),-2,320)':'if(gt(a,1),320,-2)'" : "'if(gt(a,1),1600,-2)':'if(gt(a,1),-2,1600)'"
  if (!making.has(key)) making.set(key, ffmpeg(['-i', join(mediaDir(media.id), media.file), '-vf', `scale=${scale}:flags=area`, '-frames:v', '1', '-q:v', part === 'thumbs' ? '4' : '3', '-y', temp]).then(() => rename(temp, target)).finally(() => making.delete(key)))
  await making.get(key)
}
