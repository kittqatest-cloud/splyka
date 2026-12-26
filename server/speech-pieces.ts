// Prepares sound for speech recognition and puts words together. No models here, so the tests run it directly.
import type { Word } from '../shared/types.ts'

export const RATE = 16000
const FRAME = RATE * 0.03

function level(audio: Float32Array, from: number, to: number) {
  let sum = 0
  for (let i = from; i < to; i++) sum += audio[i] * audio[i]
  return Math.sqrt(sum / Math.max(1, to - from))
}

/** Splits into pieces under 28 s, cutting at the quietest moment so that words stay whole. */
export function pieces(audio: Float32Array): [number, number][] {
  const list: [number, number][] = []
  const step = RATE / 10
  let from = 0
  while (from < audio.length) {
    let to = Math.min(audio.length, from + 28 * RATE)
    if (to < audio.length) {
      let quietest = Infinity
      const limit = to
      for (let at = from + 18 * RATE; at + step <= limit; at += step) {
        const l = level(audio, at, at + step)
        if (l <= quietest) {
          quietest = l
          to = at + step / 2
        }
      }
    }
    list.push([from, to])
    from = to
  }
  return list
}

/**
 * Silence must not reach the model, it may invent text. A quiet recording is not silence:
 * its loudest moments still stand out from the background.
 */
export function hasSound(audio: Float32Array, from: number, to: number) {
  const levels: number[] = []
  for (let at = from; at < to; at += FRAME) levels.push(level(audio, at, Math.min(to, at + FRAME)))
  levels.sort((a, b) => b - a)
  // A third of a second, so a single click is not taken for speech.
  const loud = levels[Math.min(levels.length - 1, 10)] ?? 0
  const background = levels[Math.floor(levels.length * 0.9)] ?? 0
  return loud > 0.004 || (loud > 0.0003 && loud > background * 4)
}

/** Joins parts of words. A part without a space in front continues the word before it. */
export function joinParts(parts: { text: string; start: number; end: number }[]): Word[] {
  const words: Word[] = []
  let fresh = false
  for (const part of parts) {
    const text = part.text.trim()
    const spaced = /^\s/.test(part.text)
    if (!text) {
      fresh ||= spaced
      continue
    }
    const last = words.at(-1)
    if (last && !spaced && !fresh) {
      last.text += text
      // A comma or a full stop is not pronounced and must not make the word longer.
      if (/[\p{L}\p{N}]/u.test(text)) last.end = Math.max(last.end, part.end)
    } else words.push({ text, start: part.start, end: part.end })
    fresh = false
  }
  return words
}

/** Moves the edges of words out of the silence around them: after a pause the model starts a word too early. */
export function fitToVoice(audio: Float32Array, words: Word[]): Word[] {
  const step = RATE / 100
  const levels = Float32Array.from({ length: Math.ceil(audio.length / step) }, (_, i) => level(audio, i * step, Math.min(audio.length, (i + 1) * step)))
  const sorted = levels.toSorted()
  const at = (share: number) => sorted[Math.floor((sorted.length - 1) * share)] ?? 0
  const quiet = Math.max(at(0.9) * 0.1, Math.min(at(0.1) * 2, at(0.9) * 0.3))
  // A few frames in a row, so that a click in a pause does not count.
  const voiced = (i: number) => levels[i] > quiet && (levels[i + 1] ?? 0) > quiet && (levels[i + 2] ?? 0) > quiet
  return words.map(word => {
    const first = Math.max(0, Math.floor(word.start * 100))
    const last = Math.min(levels.length - 1, Math.ceil(word.end * 100))
    let a = first
    while (a < last && !voiced(a)) a++
    let b = last
    while (b > a && !(levels[b - 1] > quiet)) b--
    // A word without a clear voice keeps its time.
    if (b - a < 5) return word
    // Soft sounds at the edges are quieter than the limit.
    return { ...word, start: Math.max(word.start, a / 100 - 0.04), end: Math.min(word.end, b / 100 + 0.06) }
  })
}
