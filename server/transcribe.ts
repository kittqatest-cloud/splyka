import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { MediaClip, TranscribeJob } from '../shared/types.ts'
import { renderAudio } from './audio.ts'
import { getMedia } from './media.ts'
import { saveWords } from './notes.ts'
import { paths } from './paths.ts'

/** Folder inside tools/. Kept short: the ONNX runtime cannot open paths over 260 characters. */
export const MODEL = 'asr'
const modelFiles = ['encoder_model.onnx', 'decoder_model_merged_quantized.onnx'].map(f => join(paths.tools, MODEL, 'onnx', f))
/** Encoder, decoder, joiner and tokens of the fast model. */
export const fastModel = ['encoder.onnx', 'decoder.onnx', 'joiner.onnx', 'tokens.txt'].map(f => join(paths.tools, 'speech', f))
export const fastReady = () => fastModel.every(f => existsSync(f))
export const modelReady = () => modelFiles.every(f => existsSync(f))
export const pathTooLong = () => process.platform === 'win32' && modelFiles.some(f => f.length >= 260)

/** Languages of the fast model. The others go to Whisper. */
export const FAST = ['bg', 'hr', 'cs', 'da', 'nl', 'en', 'et', 'fi', 'fr', 'de', 'el', 'hu', 'it', 'lv', 'lt', 'mt', 'pl', 'pt', 'ro', 'sk', 'sl', 'es', 'sv', 'ru', 'uk']

const jobs = new Map<string, { job: TranscribeJob; cancel: () => void }>()
export const getJob = (id: string) => jobs.get(id)?.job
export const cancelJob = (id: string) => jobs.get(id)?.cancel()

/** Recognises speech in the mix of the given clips, so word times are already timeline times. With `keep` the words are saved with that file. */
export function startTranscribe(clips: MediaClip[], language: string, keep?: string): TranscribeJob {
  const job: TranscribeJob = { id: randomUUID(), status: 'running', progress: 0, stage: 'Готовлю звук' }
  const pcm = join(paths.temp, `${job.id}.f32`)
  let child: ReturnType<typeof spawn> | undefined
  let cancelled = false
  jobs.set(job.id, { job, cancel: () => { cancelled = true; child?.kill() } })

  const run = async () => {
    const from = Math.min(...clips.map(c => c.start))
    const total = Math.max(...clips.map(c => c.start + c.duration)) - from
    // The original voice: cleaning takes away sounds that help to tell words apart.
    const shifted = clips.map(c => ({ clip: { ...c, start: c.start - from, volume: 1, voice: undefined, keys: undefined, fadeIn: 0, fadeOut: 0 }, before: 0, after: 0 }))
    await renderAudio(shifted, total, pcm, ['-ac', '1', '-ar', '16000', '-f', 'f32le'])
    if (cancelled) throw new Error('cancelled')
    job.stage = 'Загружаю модель'
    await new Promise<void>((resolve, reject) => {
      child = spawn(process.execPath, [join(import.meta.dirname, 'transcribe-worker.ts'), pcm, language], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
      let buffer = ''
      let errors = ''
      child.stdout!.on('data', d => {
        buffer += d
        const lines = buffer.split('\n')
        buffer = lines.pop()!
        for (const line of lines) {
          if (!line.startsWith('{')) continue
          const message = JSON.parse(line)
          if (message.progress !== undefined) Object.assign(job, { progress: message.progress, stage: 'Распознаю речь' })
          if (message.need) job.need = message.need
          if (message.words) job.result = {
            language: message.language,
            words: message.words.map((w: { text: string; start: number; end: number }) => ({ ...w, start: w.start + from, end: w.end + from })),
          }
        }
      })
      child.stderr!.on('data', d => (errors = (errors + d).slice(-3000)))
      child.on('error', reject)
      child.on('close', code => (code === 0 && (job.result || job.need) ? resolve() : reject(new Error(errors || `exit code ${code}`))))
    })
    const media = keep && job.result ? getMedia(keep) : undefined
    if (media) await saveWords(media, job.result!)
    Object.assign(job, job.need ? { status: 'error', error: 'Для этого языка нужна ещё одна модель.' } : { status: 'done', progress: 1 })
  }

  run().catch(error => {
    if (!cancelled) console.error('transcribe failed', error.message)
    Object.assign(job, { status: 'error', error: cancelled ? 'Остановлено' : 'Не удалось распознать речь. Подробности в журнале Splyka.' })
  }).finally(() => rm(pcm, { force: true }))
  return job
}
