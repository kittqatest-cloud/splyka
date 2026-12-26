import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fitToVoice, hasSound, joinParts, pieces, RATE } from '../server/speech-pieces.ts'

/** A tone where the parts say so, a faint background elsewhere. */
const sound = (seconds: number, loud: [number, number][], volume: number, background: number) =>
  Float32Array.from({ length: seconds * RATE }, (_, i) => Math.sin(i / 7) * (loud.some(([a, b]) => i / RATE >= a && i / RATE < b) ? volume : background))

test('a very quiet voice is not taken for silence', () => {
  assert.ok(hasSound(sound(10, [[3, 5]], 0.003, 0.00005), 0, 10 * RATE))
  assert.ok(hasSound(sound(10, [[3, 5]], 0.1, 0.001), 0, 10 * RATE))
})

test('silence, an even hum and a click are not speech', () => {
  assert.equal(hasSound(new Float32Array(10 * RATE), 0, 10 * RATE), false)
  assert.equal(hasSound(sound(10, [], 0, 0.002), 0, 10 * RATE), false)
  assert.equal(hasSound(sound(10, [[3, 3.05]], 0.5, 0.0001), 0, 10 * RATE), false)
})

test('parts of a word are joined, a hyphen does not cut a word in two', () => {
  const part = (text: string, start: number, end: number) => ({ text, start, end })
  const words = joinParts([part(' что', 0, 0.3), part('-то', 0.3, 0.5), part(' на', 0.6, 0.7), part('ш', 0.7, 0.8), part('.', 0.9, 1.4), part(' ', 1.5, 1.5), part('Да', 1.6, 1.8)])
  assert.deepEqual(words.map(w => w.text), ['что-то', 'наш.', 'Да'])
  assert.equal(words[0].end, 0.5)
  assert.equal(words[1].end, 0.8, 'a full stop does not make the word longer')
})

test('a word that starts in a pause is moved to the voice', () => {
  const audio = sound(4, [[1, 2]], 0.1, 0.0005)
  const [word] = fitToVoice(audio, [{ text: 'раз', start: 0.6, end: 2.5 }])
  assert.ok(Math.abs(word.start - 0.96) < 0.03, `${word.start}`)
  assert.ok(Math.abs(word.end - 2.06) < 0.04, `${word.end}`)
  const [lost] = fitToVoice(audio, [{ text: 'два', start: 3, end: 3.4 }])
  assert.deepEqual([lost.start, lost.end], [3, 3.4], 'a word without a voice keeps its time')
})

test('long sound is cut in a pause', () => {
  const list = pieces(sound(50, [[0, 22], [22.5, 50]], 0.1, 0.0005))
  assert.equal(list.length, 2)
  assert.ok(list[0][1] / RATE > 22 && list[0][1] / RATE < 22.5)
  assert.equal(list[1][1], 50 * RATE)
})
