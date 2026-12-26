// Says a text in a process of its own: the memory of the model is freed when it ends.
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { speakSupertonic } from './supertonic.ts'

const { writeWave } = createRequire(import.meta.url)('sherpa-onnx-node')
const [textFile, output, voice, speed] = process.argv.slice(2)
const audio = await speakSupertonic(readFileSync(textFile, 'utf8'), voice, Number(speed))
if (!audio.samples.length) throw new Error('Empty speech')
writeWave(output, audio)
process.exit(0)
