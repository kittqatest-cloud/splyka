// Downloads FFmpeg and the speech model into tools/. Safe to run again: finished files are skipped.
import { createHash } from 'node:crypto'
import { createReadStream, existsSync } from 'node:fs'
import { cp, mkdir, open, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { pipeline } from 'node:stream/promises'

const root = join(import.meta.dirname, '..')
const tools = join(root, 'tools')
// GitHub copy of the gyan.dev build, by the same author. The checksum is the one published on gyan.dev.
const FFMPEG_VERSION = '9.1'
const FFMPEG_URL = `https://github.com/GyanD/codexffmpeg/releases/download/${FFMPEG_VERSION}/ffmpeg-${FFMPEG_VERSION}-essentials_build.zip`
const FFMPEG_SHA256 = 'b9bbbb3acece000cbeec994f856649354e52c773807841e78908374b24d658fd'
const MODEL = 'onnx-community/whisper-small_timestamped'
const MODEL_FILES = [
  'config.json', 'generation_config.json', 'preprocessor_config.json',
  'tokenizer.json', 'tokenizer_config.json',
  'onnx/encoder_model.onnx', 'onnx/decoder_model_merged_quantized.onnx',
]

const CHUNK = 4 * 1024 * 1024
const CONNECTIONS = 6

async function retry<T>(fn: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn()
    } catch (error) {
      if (attempt === 6) throw error
      await new Promise(r => setTimeout(r, 1500 * attempt))
    }
  }
}

/** Downloads in ranges over several connections. An interrupted download continues where it stopped. */
async function download(url: string, target: string) {
  if (existsSync(target)) return
  await mkdir(dirname(target), { recursive: true })
  const name = target.slice(root.length + 1)
  const probe = await retry(() => fetch(url, { headers: { range: 'bytes=0-0' } }))
  await probe.arrayBuffer()
  const size = Number(/\/(\d+)$/.exec(probe.headers.get('content-range') ?? '')?.[1] ?? 0)
  if (!size) {
    const res = await fetch(url)
    if (!res.ok) throw new Error(`${res.status} for ${url}`)
    await writeFile(target, Buffer.from(await res.arrayBuffer()))
    console.log('downloaded', name)
    return
  }
  const part = target + '.part'
  const list = target + '.done'
  const done = new Set<number>(existsSync(part) && existsSync(list) ? JSON.parse(await readFile(list, 'utf8')) : [])
  const file = await open(part, done.size ? 'r+' : 'w')
  const queue = Array.from({ length: Math.ceil(size / CHUNK) }, (_, i) => i).filter(i => !done.has(i))
  let shown = Date.now()
  const worker = async () => {
    for (let i = queue.shift(); i !== undefined; i = queue.shift()) {
      const from = i * CHUNK
      const to = Math.min(size, from + CHUNK) - 1
      for (let attempt = 1; ; attempt++) {
        try {
          const res = await fetch(url, { headers: { range: `bytes=${from}-${to}` }, signal: AbortSignal.timeout(180_000) })
          const data = Buffer.from(await res.arrayBuffer())
          if (res.status !== 206 || data.length !== to - from + 1) throw new Error(`${res.status} for ${url}`)
          await file.write(data, 0, data.length, from)
          break
        } catch (error) {
          if (attempt === 12) throw error
          await new Promise(r => setTimeout(r, Math.min(20_000, 1000 * 2 ** attempt)))
        }
      }
      done.add(i)
      await writeFile(list, JSON.stringify([...done]))
      if (Date.now() - shown > 15000) {
        shown = Date.now()
        console.log(name, Math.round((done.size * CHUNK * 100) / size) + '%')
      }
    }
  }
  try {
    await Promise.all(Array.from({ length: CONNECTIONS }, worker))
  } finally {
    await file.close()
  }
  await rename(part, target)
  await rm(list, { force: true })
  console.log('downloaded', name)
}

async function sha256(path: string) {
  const hash = createHash('sha256')
  await pipeline(createReadStream(path), hash)
  return hash.digest('hex')
}

async function setupFfmpeg() {
  const dir = join(tools, 'ffmpeg')
  if (existsSync(join(dir, 'ffmpeg.exe')) && existsSync(join(dir, 'ffprobe.exe'))) return
  const work = join(tools, 'ffmpeg-download')
  const zip = join(work, 'ffmpeg.zip')
  await download(FFMPEG_URL, zip)
  if ((await sha256(zip)) !== FFMPEG_SHA256) {
    await rm(zip)
    throw new Error('FFmpeg checksum mismatch, the file was removed. Run the setup again.')
  }
  // Windows' own bsdtar unpacks zip files.
  execFileSync('C:\\Windows\\System32\\tar.exe', ['-xf', zip, '-C', work])
  const folder = (await readdir(work)).find(name => name.startsWith('ffmpeg-') )!
  await mkdir(dir, { recursive: true })
  for (const name of ['ffmpeg.exe', 'ffprobe.exe']) await cp(join(work, folder, 'bin', name), join(dir, name))
  await cp(join(work, folder, 'LICENSE'), join(dir, 'LICENSE.txt'))
  await rm(work, { recursive: true })
  console.log('ffmpeg ready, checksum ok')
}

const setupModel = () => Promise.all(MODEL_FILES.map(file =>
  download(`https://huggingface.co/${MODEL}/resolve/main/${file}`, join(tools, 'asr', file))))

// Better and faster than Whisper in 25 European languages. Whisper stays for the others.
const SPEECH = 'https://huggingface.co/csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8/resolve/main'
const setupSpeech = () => Promise.all([
  checked(`${SPEECH}/encoder.int8.onnx`, join(tools, 'speech', 'encoder.onnx'), '75746d7d8c3c386eb12e4a853f97bc821c577f2635aba078777ed3466c5dfd2f'),
  checked(`${SPEECH}/decoder.int8.onnx`, join(tools, 'speech', 'decoder.onnx'), '0222a86147299d4dee90edf95b6d13827edb42ad8b7c9cf0b2582f030937c0b5'),
  checked(`${SPEECH}/joiner.int8.onnx`, join(tools, 'speech', 'joiner.onnx'), 'cbd02f3696e9944970111fb439d9c3fd365a80374565f13f2b9c7007d253fc98'),
  checked(`${SPEECH}/tokens.txt`, join(tools, 'speech', 'tokens.txt')),
])

// Second stage: background removal and voice cleaning.
const SHERPA = 'https://github.com/k2-fsa/sherpa-onnx/releases/download'

async function checked(url: string, target: string, sum?: string) {
  if (existsSync(target)) return
  const fresh = target + '.new'
  await download(url, fresh)
  if (sum && (await sha256(fresh)) !== sum) {
    await rm(fresh)
    throw new Error(`Checksum mismatch for ${url}, the file was removed. Run the setup again.`)
  }
  await rename(fresh, target)
}

const setupMatting = () => checked('https://github.com/PeterL1n/RobustVideoMatting/releases/download/v1.0.0/rvm_mobilenetv3_fp32.onnx', join(tools, 'matting.onnx'))
const setupDenoise = () => checked(`${SHERPA}/speech-enhancement-models/dpdfnet2_48khz_hr.onnx`, join(tools, 'denoise.onnx'),
  '0b399f8a58dc4d70d8cd97541f5c39869406145193b957d00a03b66070944928')

// Fourth stage: following an object and enlarging the picture.
const HF = 'https://huggingface.co'
const setupTracker = () => checked(`${HF}/opencv/object_tracking_vittrack/resolve/main/object_tracking_vittrack_2023sep.onnx`, join(tools, 'track.onnx'),
  '2990f0b7cd44d92afa48cd97db6de7be113fc1d9594fddb74e2725c10478e91d')
const setupUpscale = () => checked(`${HF}/EasyImageSharp/EasyImageSharp-models/resolve/main/realesrgan_general_x4v3.onnx`, join(tools, 'upscale.onnx'),
  'aaa2b465d2258bdcc30d51076bc358da00d1595d2fa05697979e782f97de325a')

// Smooth slow motion: draws the frames between two frames.
const setupBetween = () => checked(`${HF}/walterlow/RIFE_fp32_timestep/resolve/main/RIFE_fp32_timestep.onnx`, join(tools, 'between.onnx'),
  '4da60c1f20d42dba4f21503140940aa48a488585ead977532bf22e95a0319327')

// Ten voices that read Russian, Ukrainian and English.
const SUPERTONIC = `${HF}/Supertone/supertonic-3/resolve/main`
const SUPERTONIC_FILES: [string, string, string][] = [
  ['onnx/duration_predictor.onnx', 'duration_predictor.onnx', 'c3eb91414d5ff8a7a239b7fe9e34e7e2bf8a8140d8375ffb14718b1c639325db'],
  ['onnx/text_encoder.onnx', 'text_encoder.onnx', 'c7befd5ea8c3119769e8a6c1486c4edc6a3bc8365c67621c881bbb774b9902ff'],
  ['onnx/vector_estimator.onnx', 'vector_estimator.onnx', '883ac868ea0275ef0e991524dc64f16b3c0376efd7c320af6b53f5b780d7c61c'],
  ['onnx/vocoder.onnx', 'vocoder.onnx', '085de76dd8e8d5836d6ca66826601f615939218f90e519f70ee8a36ed2a4c4ba'],
  ['onnx/tts.json', 'tts.json', '42078d3aef1cd43ab43021f3c54f47d2d75ceb4e75f627f118890128b06a0d09'],
  ['onnx/unicode_indexer.json', 'unicode_indexer.json', '9bf7346e43883a81f8645c81224f786d43c5b57f3641f6e7671a7d6c493cb24f'],
  ['voice_styles/M1.json', 'styles/M1.json', 'e35604687f5d23694b8e91593a93eec0e4eca6c0b02bb8ed69139ab2ea6b0a5b'],
  ['voice_styles/M2.json', 'styles/M2.json', 'b76cbf62bac707c710cf0ae5aba5e31eea1a6339a9734bfae33ab98499534a50'],
  ['voice_styles/M3.json', 'styles/M3.json', 'ea1ac35ccb91b0d7ecad533a2fbd0eec10c91513d8951e3b25fbba99954e159b'],
  ['voice_styles/M4.json', 'styles/M4.json', 'ca8eefad4fcd989c9379032ff3e50738adc547eeb5e221b82593a6d7b3bac303'],
  ['voice_styles/M5.json', 'styles/M5.json', 'dd22b92740314321f8ae11c5e87f8dd60d060f15dd3a632b5adf77f471f77af2'],
  ['voice_styles/F1.json', 'styles/F1.json', 'bbdec6ee00231c2c742ad05483df5334cab3b52fda3ba38e6a07059c4563dbc2'],
  ['voice_styles/F2.json', 'styles/F2.json', '7c722c6a72707b1a77f035d67f0d1351ba187738e06f7683e8c72b1df3477fc6'],
  ['voice_styles/F3.json', 'styles/F3.json', '12f6ef2573baa2defa1128069cb59f203e3ab67c92af77b42df8a0e3a2f7c6ab'],
  ['voice_styles/F4.json', 'styles/F4.json', 'c2fa764c1225a76dfc3e2c73e8aa4f70d9ee48793860eb34c295fff01c2e032b'],
  ['voice_styles/F5.json', 'styles/F5.json', '45966e73316415626cf41a7d1c6f3b4c70dbc1ba2bee5c1978ef0ce33244fc8d'],
]
const setupVoices = () => Promise.all(SUPERTONIC_FILES.map(([from, to, sum]) => checked(`${SUPERTONIC}/${from}`, join(tools, 'supertonic', to), sum)))

await Promise.all([setupFfmpeg(), setupModel(), setupSpeech(), setupMatting(), setupDenoise(), setupTracker(), setupUpscale(), setupBetween(), setupVoices()])
console.log('setup complete')
