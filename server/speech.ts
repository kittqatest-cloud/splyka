import { randomUUID } from 'node:crypto'
import { createReadStream, existsSync } from 'node:fs'
import { rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Voice } from '../shared/types.ts'
import { runWorker } from './derive.ts'
import { importMedia } from './media.ts'
import { paths } from './paths.ts'

// The model reads Russian, Ukrainian and English with every voice and finds the language by itself.
const VOICES: Voice[] = [
  ...['M1', 'M2', 'M3', 'M4', 'M5'].map((id, i) => ({ id, name: `Мужской ${i + 1}` })),
  ...['F1', 'F2', 'F3', 'F4', 'F5'].map((id, i) => ({ id, name: `Женский ${i + 1}` })),
]
export const listVoices = (): Voice[] => VOICES.filter(v => existsSync(join(paths.supertonic, 'vocoder.onnx')) && existsSync(join(paths.supertonic, 'styles', `${v.id}.json`)))

/** Says the text and puts the recording into the library as an ordinary sound file. */
export async function speak(text: string, voiceId: string, speed: number) {
  const voice = VOICES.find(v => v.id === voiceId)
  if (!voice) throw Object.assign(new Error('Нет такого голоса.'), { status: 400 })
  const base = join(paths.temp, randomUUID())
  try {
    await writeFile(`${base}.txt`, text)
    await runWorker('speech-worker.ts', [`${base}.txt`, `${base}.wav`, voice.id, String(speed)], () => {})
    const words = text.replace(/\s+/g, ' ').trim()
    return await importMedia(`${voice.name}: ${words.length > 40 ? words.slice(0, 40) + '…' : words.replace(/[.\s]+$/, '')}.wav`, createReadStream(`${base}.wav`))
  } finally {
    await Promise.all(['txt', 'wav'].map(e => rm(`${base}.${e}`, { force: true })))
  }
}
