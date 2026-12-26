// Separate process: the models take over a gigabyte of memory, which is freed when the process ends.
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import type { Word } from '../shared/types.ts'
import { paths } from './paths.ts'
import { fitToVoice, hasSound, joinParts, pieces, RATE } from './speech-pieces.ts'
import { fastModel, fastReady, MODEL } from './transcribe.ts'

/** Languages of the fast model. The others go to Whisper. */
const FAST = ['bg', 'hr', 'cs', 'da', 'nl', 'en', 'et', 'fi', 'fr', 'de', 'el', 'hu', 'it', 'lv', 'lt', 'mt', 'pl', 'pt', 'ro', 'sk', 'sl', 'es', 'sv', 'ru', 'uk']
const send = (message: object) => process.stdout.write(JSON.stringify(message) + '\n')

const [file, requested] = process.argv.slice(2)
const raw = readFileSync(file)
const audio = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength))
const parts = pieces(audio).filter(([from, to]) => hasSound(audio, from, to))

type Recognise = (samples: Float32Array) => Word[] | Promise<Word[]>
/** In a language it does not know the fast model says little and is unsure: about -0.7 against -0.02. */
const SURE = -0.15

function loadFast() {
  const { OfflineRecognizer } = createRequire(import.meta.url)('sherpa-onnx-node')
  const [encoder, decoder, joiner, tokens] = fastModel
  const recognizer = new OfflineRecognizer({
    featConfig: { sampleRate: RATE, featureDim: 80 },
    modelConfig: { transducer: { encoder, decoder, joiner }, tokens, numThreads: 6, provider: 'cpu', modelType: 'nemo_transducer', debug: 0 },
  })
  return (samples: Float32Array) => {
    const stream = recognizer.createStream()
    stream.acceptWaveform({ samples, sampleRate: RATE })
    recognizer.decode(stream)
    const { tokens, timestamps, durations, ys_log_probs: scores } = recognizer.getResult(stream) as { tokens: string[]; timestamps: number[]; durations?: number[]; ys_log_probs?: number[] }
    return {
      words: joinParts(tokens.map((text, i) => ({ text, start: timestamps[i], end: timestamps[i] + (durations?.[i] || 0.1) }))),
      sure: tokens.length > 2 && (scores ?? []).reduce((sum, v) => sum + v, 0) / tokens.length > SURE,
    }
  }
}

async function loadWhisper() {
  const { env, pipeline, Tensor } = await import('@huggingface/transformers')
  env.localModelPath = paths.tools
  env.allowRemoteModels = false
  const asr: any = await pipeline('automatic-speech-recognition', MODEL, {
    dtype: { encoder_model: 'fp32', decoder_model_merged: 'q8' } as never,
  })

  /** Asks the model for the language token that follows the start token. */
  const detect = async (sample: Float32Array) => {
    const { input_features } = await asr.processor(sample)
    const start = BigInt(asr.model.config.decoder_start_token_id)
    const { logits } = await asr.model({ input_features, decoder_input_ids: new Tensor('int64', [start], [1, 1]) })
    let best = 'en'
    let top = -Infinity
    for (const [token, id] of Object.entries(asr.model.generation_config.lang_to_id as Record<string, number>)) {
      if (Number(logits.data[id]) <= top) continue
      top = Number(logits.data[id])
      best = token.replace(/[<|>]/g, '')
    }
    return best
  }
  const recognise = (language: string): Recognise => async samples => {
    const { chunks } = await asr(samples, { return_timestamps: 'word', language, task: 'transcribe' })
    return joinParts((chunks ?? []).map((c: { text: string; timestamp: [number | null, number | null] }) => {
      const start = c.timestamp[0] ?? 0
      return { text: c.text, start, end: c.timestamp[1] ?? start + 0.3 }
    }))
  }
  return { detect, recognise }
}

let language = requested
let recognise: Recognise | undefined
if (parts.length) {
  if (fastReady() && (requested === 'auto' || FAST.includes(requested))) {
    const fast = loadFast()
    // The start may be music or noise, so a few pieces get a chance.
    if (requested !== 'auto' || parts.slice(0, 3).some(part => fast(audio.slice(...part)).sure)) recognise = samples => fast(samples).words
  }
  if (!recognise) {
    const whisper = await loadWhisper()
    if (requested === 'auto') language = await whisper.detect(audio.slice(...parts[0]))
    recognise = whisper.recognise(language)
  }
}
send({ progress: 0.02 })

const words: Word[] = []
let done = 0
for (const [from, to] of parts) {
  const length = (to - from) / RATE
  let last = 0
  const samples = audio.slice(from, to)
  for (const word of fitToVoice(samples, await recognise!(samples))) {
    const start = Math.min(length, Math.max(last, word.start))
    const end = Math.min(length, Math.max(start + 0.05, word.end))
    last = start
    const before = words.at(-1)
    if (before) before.end = Math.max(before.start + 0.05, Math.min(before.end, start + from / RATE))
    words.push({ text: word.text, start: start + from / RATE, end: end + from / RATE })
  }
  send({ progress: 0.02 + (0.98 * ++done) / parts.length })
}
send({ language, words })
process.exit(0)
