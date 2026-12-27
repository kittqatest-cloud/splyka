// Everything that is downloaded apart from the program: FFmpeg and the models. Each part comes when it is needed for the first time.
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { cp, mkdir, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { ModelId, ModelState } from '../shared/types.ts'
import { download } from './download.ts'
import { paths } from './paths.ts'

const HF = 'https://huggingface.co'
const WHISPER = `${HF}/onnx-community/whisper-small_timestamped/resolve/main`
const PARAKEET = `${HF}/csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8/resolve/main`
const SAM = `${HF}/jax-image-tools/sam21-tiny-video-onnx/resolve/main`
const SUPERTONIC = `${HF}/Supertone/supertonic-3/resolve/main`
// GitHub copy of the gyan.dev build, by the same author. The checksum is the one published on gyan.dev.
const FFMPEG = 'https://github.com/GyanD/codexffmpeg/releases/download/9.1/ffmpeg-9.1-essentials_build.zip'

interface Model {
  name: string
  /** Megabytes of the whole download, for the question to the user. */
  size: number
  /** Address, place inside tools/, SHA-256. */
  files: [string, string, string][]
  /** The files that have to be there, when they differ from the downloaded ones. */
  result?: string[]
  finish?: () => Promise<void>
}

const run = promisify(execFile)
async function unpackFfmpeg() {
  const work = join(paths.tools, 'ffmpeg-download')
  // Windows' own bsdtar unpacks zip files. It cannot open a path with Russian letters, so it gets short names.
  await run('C:\\Windows\\System32\\tar.exe', ['-xf', 'ffmpeg.zip'], { cwd: work, windowsHide: true })
  const folder = join(work, (await readdir(work)).find(name => name.startsWith('ffmpeg-'))!)
  const dir = join(paths.tools, 'ffmpeg')
  await mkdir(dir, { recursive: true })
  await cp(join(folder, 'LICENSE'), join(dir, 'LICENSE.txt'))
  for (const name of ['ffprobe.exe', 'ffmpeg.exe']) await cp(join(folder, 'bin', name), join(dir, name))
  await rm(work, { recursive: true, maxRetries: 10, retryDelay: 300 })
}

const MODELS: Record<ModelId, Model> = {
  ffmpeg: {
    name: 'FFmpeg, основа редактора', size: 119,
    files: [[FFMPEG, 'ffmpeg-download/ffmpeg.zip', 'b9bbbb3acece000cbeec994f856649354e52c773807841e78908374b24d658fd']],
    result: ['ffmpeg/ffmpeg.exe', 'ffmpeg/ffprobe.exe'], finish: unpackFfmpeg,
  },
  captions: { name: 'Субтитры', size: 672, files: [
    [`${PARAKEET}/encoder.int8.onnx`, 'speech/encoder.onnx', '75746d7d8c3c386eb12e4a853f97bc821c577f2635aba078777ed3466c5dfd2f'],
    [`${PARAKEET}/decoder.int8.onnx`, 'speech/decoder.onnx', '0222a86147299d4dee90edf95b6d13827edb42ad8b7c9cf0b2582f030937c0b5'],
    [`${PARAKEET}/joiner.int8.onnx`, 'speech/joiner.onnx', 'cbd02f3696e9944970111fb439d9c3fd365a80374565f13f2b9c7007d253fc98'],
    [`${PARAKEET}/tokens.txt`, 'speech/tokens.txt', 'd58544679ea4bc6ac563d1f545eb7d474bd6cfa467f0a6e2c1dc1c7d37e3c35d'],
  ] },
  languages: { name: 'Субтитры на других языках', size: 512, files: [
    [`${WHISPER}/config.json`, 'asr/config.json', '457854d452f17661e197d74aee12b8e74fb75ba30ebfaa7426d0d61ea1e08a18'],
    [`${WHISPER}/generation_config.json`, 'asr/generation_config.json', 'f538b28220c6a6d6f1af1458d4141cacb4ef4963df3de98a19490440c412ddf0'],
    [`${WHISPER}/preprocessor_config.json`, 'asr/preprocessor_config.json', 'a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d'],
    [`${WHISPER}/tokenizer.json`, 'asr/tokenizer.json', '27fc476bfe7f17299480be2273fc0608e4d5a99aba2ab5dec5374b4482d1a566'],
    [`${WHISPER}/tokenizer_config.json`, 'asr/tokenizer_config.json', '2a4c4281cf9f51ac6ccc406fdc711a087afe6530f671fa7b80953edc498275ce'],
    [`${WHISPER}/onnx/decoder_model_merged_quantized.onnx`, 'asr/onnx/decoder_model_merged_quantized.onnx', 'c831996a6d5a535cf17447b0d7ecc36da6b72696e6fb906852ba6136b9199abb'],
    [`${WHISPER}/onnx/encoder_model.onnx`, 'asr/onnx/encoder_model.onnx', 'c0908c1ef2326f5487d1f77e56c6925f910ae56c87fa269ed885682ac851e588'],
  ] },
  cutout: { name: 'Удаление фона', size: 15, files: [['https://github.com/PeterL1n/RobustVideoMatting/releases/download/v1.0.0/rvm_mobilenetv3_fp32.onnx', 'matting.onnx', '88d4531297118f595bf2fd60f6f566aec2e559393802d1f436c380f0cbbd2828']] },
  voice: { name: 'Очистка голоса', size: 11, files: [['https://github.com/k2-fsa/sherpa-onnx/releases/download/speech-enhancement-models/dpdfnet2_48khz_hr.onnx', 'denoise.onnx', '0b399f8a58dc4d70d8cd97541f5c39869406145193b957d00a03b66070944928']] },
  track: { name: 'Слежение за объектом', size: 1, files: [[`${HF}/opencv/object_tracking_vittrack/resolve/main/object_tracking_vittrack_2023sep.onnx`, 'track.onnx', '2990f0b7cd44d92afa48cd97db6de7be113fc1d9594fddb74e2725c10478e91d']] },
  enlarge: { name: 'Улучшение качества', size: 5, files: [[`${HF}/EasyImageSharp/EasyImageSharp-models/resolve/main/realesrgan_general_x4v3.onnx`, 'upscale.onnx', 'aaa2b465d2258bdcc30d51076bc358da00d1595d2fa05697979e782f97de325a']] },
  smooth: { name: 'Плавное замедление', size: 22, files: [[`${HF}/walterlow/RIFE_fp32_timestep/resolve/main/RIFE_fp32_timestep.onnx`, 'between.onnx', '4da60c1f20d42dba4f21503140940aa48a488585ead977532bf22e95a0319327']] },
  object: { name: 'Вырезание предмета по клику', size: 165, files: [
    [`${SAM}/vision_encoder.onnx`, 'object/vision_encoder.onnx', '98311f41182f40c57cac2522180fff34b53931ce981412ddd8643ec27fb830e3'],
    [`${SAM}/mask_decoder.onnx`, 'object/mask_decoder.onnx', '6e75023b52586314ab1dcf5a49fb9731a983ffe2b7b2a419bd42cd2b2e77effa'],
    [`${SAM}/memory_attention.onnx`, 'object/memory_attention.onnx', 'afd5045a8fe48628d4da49a82b77351a43f7554f1f101a5052ab74aae69e3737'],
    [`${SAM}/memory_encoder.onnx`, 'object/memory_encoder.onnx', '3a97e8ba25180b39e938ab52a0c4d085007b25f3e919f5672d4ecbcdd2ab9ee3'],
  ] },
  stems: { name: 'Голос отдельно от музыки', size: 174, files: [[`${HF}/Ghilda/htdemucs-onnx/resolve/main/htdemucs.onnx`, 'stems/htdemucs.onnx', 'e528a932a7d091e15938369135569884b62c2193fb11044c3d4a0d4c7b9221af']] },
  speech: { name: 'Голоса для озвучки', size: 401, files: [
    [`${SUPERTONIC}/onnx/duration_predictor.onnx`, 'supertonic/duration_predictor.onnx', 'c3eb91414d5ff8a7a239b7fe9e34e7e2bf8a8140d8375ffb14718b1c639325db'],
    [`${SUPERTONIC}/onnx/text_encoder.onnx`, 'supertonic/text_encoder.onnx', 'c7befd5ea8c3119769e8a6c1486c4edc6a3bc8365c67621c881bbb774b9902ff'],
    [`${SUPERTONIC}/onnx/vector_estimator.onnx`, 'supertonic/vector_estimator.onnx', '883ac868ea0275ef0e991524dc64f16b3c0376efd7c320af6b53f5b780d7c61c'],
    [`${SUPERTONIC}/onnx/vocoder.onnx`, 'supertonic/vocoder.onnx', '085de76dd8e8d5836d6ca66826601f615939218f90e519f70ee8a36ed2a4c4ba'],
    [`${SUPERTONIC}/onnx/tts.json`, 'supertonic/tts.json', '42078d3aef1cd43ab43021f3c54f47d2d75ceb4e75f627f118890128b06a0d09'],
    [`${SUPERTONIC}/onnx/unicode_indexer.json`, 'supertonic/unicode_indexer.json', '9bf7346e43883a81f8645c81224f786d43c5b57f3641f6e7671a7d6c493cb24f'],
    [`${SUPERTONIC}/voice_styles/M1.json`, 'supertonic/styles/M1.json', 'e35604687f5d23694b8e91593a93eec0e4eca6c0b02bb8ed69139ab2ea6b0a5b'],
    [`${SUPERTONIC}/voice_styles/M2.json`, 'supertonic/styles/M2.json', 'b76cbf62bac707c710cf0ae5aba5e31eea1a6339a9734bfae33ab98499534a50'],
    [`${SUPERTONIC}/voice_styles/M3.json`, 'supertonic/styles/M3.json', 'ea1ac35ccb91b0d7ecad533a2fbd0eec10c91513d8951e3b25fbba99954e159b'],
    [`${SUPERTONIC}/voice_styles/M4.json`, 'supertonic/styles/M4.json', 'ca8eefad4fcd989c9379032ff3e50738adc547eeb5e221b82593a6d7b3bac303'],
    [`${SUPERTONIC}/voice_styles/M5.json`, 'supertonic/styles/M5.json', 'dd22b92740314321f8ae11c5e87f8dd60d060f15dd3a632b5adf77f471f77af2'],
    [`${SUPERTONIC}/voice_styles/F1.json`, 'supertonic/styles/F1.json', 'bbdec6ee00231c2c742ad05483df5334cab3b52fda3ba38e6a07059c4563dbc2'],
    [`${SUPERTONIC}/voice_styles/F2.json`, 'supertonic/styles/F2.json', '7c722c6a72707b1a77f035d67f0d1351ba187738e06f7683e8c72b1df3477fc6'],
    [`${SUPERTONIC}/voice_styles/F3.json`, 'supertonic/styles/F3.json', '12f6ef2573baa2defa1128069cb59f203e3ab67c92af77b42df8a0e3a2f7c6ab'],
    [`${SUPERTONIC}/voice_styles/F4.json`, 'supertonic/styles/F4.json', 'c2fa764c1225a76dfc3e2c73e8aa4f70d9ee48793860eb34c295fff01c2e032b'],
    [`${SUPERTONIC}/voice_styles/F5.json`, 'supertonic/styles/F5.json', '45966e73316415626cf41a7d1c6f3b4c70dbc1ba2bee5c1978ef0ce33244fc8d'],
  ] },
}

const at = (file: string) => join(paths.tools, file)
export const isModel = (id: string): id is ModelId => id in MODELS
export const modelIds = Object.keys(MODELS) as ModelId[]
export const hasModel = (id: ModelId) => (MODELS[id].result ?? MODELS[id].files.map(f => f[1])).every(f => existsSync(at(f)))

/** Stops a request that needs a part the user has not downloaded yet. The page then offers to download it. */
export function needModel(id: ModelId) {
  if (!hasModel(id)) throw Object.assign(new Error(`Сначала нужно скачать: ${MODELS[id].name}.`), { status: 409, need: id })
}

const loading = new Map<ModelId, { bytes: number; abort: AbortController; finished: Promise<void> }>()
const failed = new Map<ModelId, string>()

export function modelState(id: ModelId): ModelState {
  const { name, size } = MODELS[id]
  const job = loading.get(id)
  return {
    id, name, size, status: job ? 'loading' : hasModel(id) ? 'ready' : failed.has(id) ? 'error' : 'none',
    progress: job ? Math.min(0.99, job.bytes / (size * 1e6)) : 0, error: failed.get(id),
  }
}

/** Starts the download, or joins the one that is running. */
export function fetchModel(id: ModelId) {
  const running = loading.get(id)
  if (running) return running.finished
  if (hasModel(id)) return Promise.resolve()
  failed.delete(id)
  const model = MODELS[id]
  const job = { bytes: 0, abort: new AbortController(), finished: Promise.resolve() }
  job.finished = (async () => {
    for (const [url, file, sum] of model.files) await download(url, at(file), { sum, signal: job.abort.signal, onBytes: n => (job.bytes += n) })
    await model.finish?.()
  })().catch(error => {
    if (job.abort.signal.aborted) return
    console.error('download failed', id, error.message)
    failed.set(id, /ENOSPC/.test(String(error)) ? 'На диске не хватает места.' : 'Не удалось скачать. Проверьте интернет и попробуйте ещё раз: загрузка продолжится с того же места.')
  }).finally(() => loading.delete(id))
  loading.set(id, job)
  return job.finished
}
export const stopModel = (id: ModelId) => loading.get(id)?.abort.abort()
