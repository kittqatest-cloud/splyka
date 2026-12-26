// Changes the speed of a sound along a curve and keeps its pitch.
import { setImmediate } from 'node:timers/promises'

const WINDOW = 2048
const HOP = WINDOW / 2
/** How far a piece may move from its exact place to continue the wave without a jump, in samples. */
const SEARCH = 640
const shape = Float32Array.from({ length: WINDOW }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / WINDOW))

/**
 * Overlaps short pieces of the input. `position` gives the input sample for an output sample, so the result never
 * drifts away from the picture. Samples are interleaved stereo; the output has `length` samples per channel.
 */
export async function stretch(input: Float32Array, length: number, position: (sample: number) => number) {
  const size = input.length / 2
  const mono = new Float32Array(size)
  for (let i = 0; i < size; i++) mono[i] = input[2 * i] + input[2 * i + 1]
  const output = new Float32Array(length * 2)

  /** Likeness of the wave at `a` to the wave at `b`. */
  const likeness = (a: number, b: number, step: number) => {
    let sum = 0
    let energy = 1e-9
    for (let i = 0; i < HOP; i += step) {
      const x = mono[a + i] ?? 0
      sum += x * (mono[b + i] ?? 0)
      energy += x * x
    }
    return sum / Math.sqrt(energy)
  }

  // The middle of a piece is the loudest part, so the middle goes to its exact place.
  const place = (out: number) => Math.round(position(out + HOP)) - HOP
  let previous = 0
  for (let out = -HOP, n = 0; out < length; out += HOP, n++) {
    const exact = place(out)
    let start = exact
    if (n) {
      const next = previous + HOP
      let best = -Infinity
      const consider = (at: number, step: number) => {
        const score = likeness(at, next, step)
        if (score > best) {
          best = score
          start = at
        }
      }
      for (let d = -SEARCH; d <= SEARCH; d += 8) consider(exact + d, 8)
      const rough = start
      best = -Infinity
      for (let d = -8; d <= 8; d++) consider(rough + d, 2)
      // In silence every place is alike, so the exact one is taken.
      if (best < 1e-4) start = exact
    }
    for (let i = Math.max(0, -out); i < WINDOW && out + i < length; i++) {
      const from = start + i
      if (from < 0 || from >= size) continue
      output[2 * (out + i)] += input[2 * from] * shape[i]
      output[2 * (out + i) + 1] += input[2 * from + 1] * shape[i]
    }
    previous = start
    if (n % 200 === 199) await setImmediate()
  }
  return output
}
