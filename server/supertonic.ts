// Speech with the Supertonic 3 model. The steps follow the reference code of its authors (MIT).
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as ort from 'onnxruntime-node'
import { paths } from './paths.ts'

/** More steps give a cleaner voice and take longer. */
const STEPS = 16
const PAUSE = 0.28

const REPLACE: [RegExp, string][] = [
  [/[–‑—−]/g, '-'], [/[_[\]|/#→←]/g, ' '], [/[«»„“”]/g, '"'], [/[‘’´`ʼ]/g, "'"], [/[♥☆♡©\\]|\p{Extended_Pictographic}/gu, ''],
  [/ ([,.!?;:'])/g, '$1'], [/\s+/g, ' '],
]
const clean = (text: string) => {
  let s = text.normalize('NFKD')
  for (const [from, to] of REPLACE) s = s.replace(from, to)
  s = s.trim()
  return /[.!?;:,'")}…]$/.test(s) ? s : `${s}.`
}

export const languageOf = (text: string) => (/[ґєії]/i.test(text) ? 'uk' : /[а-яё]/i.test(text) ? 'ru' : 'en')

/** Sentences are joined up to a length the model reads well in one breath. */
export function sentences(text: string, longest = 220) {
  const list: string[] = []
  for (const paragraph of text.split(/\n+/)) {
    let current = ''
    for (const sentence of paragraph.trim().split(/(?<=[.!?…])\s+/).filter(Boolean)) {
      if (current && current.length + sentence.length >= longest) {
        list.push(current)
        current = ''
      }
      current += (current ? ' ' : '') + sentence
    }
    if (current) list.push(current)
  }
  return list
}

interface Table { dims: number[]; data: unknown[] }
const float = (data: Float32Array | number[], dims: number[]) => new ort.Tensor('float32', data instanceof Float32Array ? data : Float32Array.from(data), dims)
const table = (t: Table) => float((t.data as number[][]).flat(Infinity as 1) as unknown as number[], t.dims)

export async function speakSupertonic(text: string, style: string, speed: number) {
  const file = (name: string) => join(paths.supertonic, name)
  const read = (name: string) => JSON.parse(readFileSync(file(name), 'utf8'))
  const config = read('tts.json')
  const index = read('unicode_indexer.json') as number[]
  const voice = read(`styles/${style}.json`) as { style_ttl: Table; style_dp: Table }
  const load = (name: string) => ort.InferenceSession.create(file(`${name}.onnx`), { logSeverityLevel: 3 })
  const [duration, encoder, estimator, vocoder] = await Promise.all(['duration_predictor', 'text_encoder', 'vector_estimator', 'vocoder'].map(load))
  const sampleRate: number = config.ae.sample_rate
  const chunk: number = config.ae.base_chunk_size * config.ttl.chunk_compress_factor
  const depth: number = config.ttl.latent_dim * config.ttl.chunk_compress_factor
  const styleText = table(voice.style_ttl)
  const styleTime = table(voice.style_dp)
  const language = languageOf(text)

  const parts: Float32Array[] = []
  for (const piece of sentences(text)) {
    // Letters the model has never seen are left out.
    const ids = [...`<${language}>${clean(piece)}</${language}>`].map(c => index[c.charCodeAt(0)]).filter(id => id !== undefined && id >= 0)
    const text_ids = new ort.Tensor('int64', BigInt64Array.from(ids, BigInt), [1, ids.length])
    const text_mask = float(new Float32Array(ids.length).fill(1), [1, 1, ids.length])
    const seconds = Number((await duration.run({ text_ids, style_dp: styleTime, text_mask })).duration.data[0]) / speed
    const { text_emb } = await encoder.run({ text_ids, style_ttl: styleText, text_mask })
    const length = Math.ceil((seconds * sampleRate) / chunk)
    const dims = [1, depth, length]
    let latent = Float32Array.from({ length: depth * length }, () => Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random()))
    const latent_mask = float(new Float32Array(length).fill(1), [1, 1, length])
    for (let step = 0; step < STEPS; step++) {
      const result = await estimator.run({ noisy_latent: float(latent, dims), text_emb, style_ttl: styleText, text_mask, latent_mask, total_step: float([STEPS], [1]), current_step: float([step], [1]) })
      latent = result.denoised_latent.data as Float32Array<ArrayBuffer>
    }
    const wave = (await vocoder.run({ latent: float(latent, dims) })).wav_tts.data as Float32Array
    if (parts.length) parts.push(new Float32Array(Math.round((PAUSE / speed) * sampleRate)))
    parts.push(wave.slice(0, Math.floor(seconds * sampleRate)))
  }
  const samples = new Float32Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const part of parts) {
    samples.set(part, at)
    at += part.length
  }
  return { samples, sampleRate }
}
