// SAM 2.1: finds the object under a click and follows it. The networks are in tools/object, the order of the steps is here.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as ort from 'onnxruntime-node'
import { paths } from './paths.ts'

/** The network sees every picture as a square of this size. */
export const SIDE = 1024
/** Side of the mask it gives. */
export const MASK = 256
const CELLS = 64 * 64
/** Memories of the last frames. The full network keeps six, three give almost the same and take half the time. */
const RECENT = 3
const POINTERS = 8

const constants = JSON.parse(readFileSync(join(import.meta.dirname, 'object-constants.json'), 'utf8'))
const floats = (name: string) => {
  const b = Buffer.from(constants[name], 'base64')
  return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength))
}
const [time, empty, pointerWeight, pointerBias] = ['time', 'empty', 'pointerWeight', 'pointerBias'].map(floats)

const options = { graphOptimizationLevel: 'all', logSeverityLevel: 3 } as const
async function load(name: string) {
  const file = join(paths.tools, 'object', `${name}.onnx`)
  try {
    return await ort.InferenceSession.create(file, { ...options, executionProviders: ['dml'] })
  } catch {
    return ort.InferenceSession.create(file, { ...options, executionProviders: ['cpu'] })
  }
}
const sessions = new Map<string, Promise<ort.InferenceSession>>()
const session = (name: string) => {
  if (!sessions.has(name)) sessions.set(name, load(name))
  return sessions.get(name)!
}

export type Features = Record<'feats0' | 'feats1' | 'feats2' | 'pos2', ort.Tensor>
/** x and y are shares of the picture from its top left corner. */
export interface Click {
  x: number
  y: number
  /** False takes a place away from the object. */
  add: boolean
}
interface Memory {
  tokens: Float32Array
  places: Float32Array
  pointer: Float32Array
  step: number
}
export interface Found {
  /** Positive inside the object. */
  mask: Float32Array
  high: ort.Tensor
  pointer: Float32Array
  /** Positive when the object is in the picture. */
  score: number
}

const planes = new Float32Array(3 * SIDE * SIDE)
const MEAN = [0.485, 0.456, 0.406]
const SPREAD = [0.229, 0.224, 0.225]

export async function look(rgb: Uint8Array): Promise<Features> {
  const n = SIDE * SIDE
  for (let c = 0; c < 3; c++) for (let i = 0; i < n; i++) planes[c * n + i] = (rgb[i * 3 + c] / 255 - MEAN[c]) / SPREAD[c]
  return (await (await session('vision_encoder')).run({ pixel_values: new ort.Tensor('float32', planes, [1, 3, SIDE, SIDE]) }, ['feats0', 'feats1', 'feats2', 'pos2'])) as unknown as Features
}

async function decode(features: Features, middle: ort.Tensor, clicks: Click[]): Promise<Found> {
  const n = Math.max(1, clicks.length)
  const points = new Float32Array(n * 2)
  const labels = new Int32Array(n).fill(-1)
  clicks.forEach((c, i) => {
    points.set([c.x * SIDE, c.y * SIDE], i * 2)
    labels[i] = Number(c.add)
  })
  const out = await (await session('mask_decoder')).run({
    feats0: features.feats0, feats1: features.feats1, feats2: middle,
    input_points: new ort.Tensor('float32', points, [1, 1, n, 2]), input_labels: new ort.Tensor('int32', labels, [1, 1, n]),
  })
  return { mask: out.pred_masks.data as Float32Array, high: out.high_res_masks as ort.Tensor, pointer: out.object_pointer.data as Float32Array, score: (out.object_score_logits.data as Float32Array)[0] }
}

/** The object under the clicks, on a picture without any history. */
export function find(features: Features, clicks: Click[]) {
  const middle = Float32Array.from(features.feats2.data as Float32Array)
  for (let c = 0; c < 256; c++) for (let i = 0; i < CELLS; i++) middle[c * CELLS + i] += empty[c]
  return decode(features, new ort.Tensor('float32', middle, [1, 256, 64, 64]), clicks)
}

/** From channels first to a list of places, or back. */
function flip(data: Float32Array, back = false) {
  const out = new Float32Array(data.length)
  for (let c = 0; c < 256; c++) for (let i = 0; i < CELLS; i++) {
    if (back) out[c * CELLS + i] = data[i * 256 + c]
    else out[i * 256 + c] = data[c * CELLS + i]
  }
  return out
}

/** Position code of a pointer that is `distance` steps away. */
function pointerPlace(distance: number) {
  const pos = distance / 15
  const code = new Float32Array(256)
  for (let i = 0; i < 128; i++) {
    const v = pos / 10000 ** ((2 * Math.floor(i / 2)) / 128)
    code[i] = Math.sin(v)
    code[128 + i] = Math.cos(v)
  }
  return pointerBias.map((b, row) => code.reduce((n, v, i) => n + v * pointerWeight[row * 256 + i], b))
}

/** Follows one object from the frame with the clicks in one direction. */
export class Tracker {
  private first: Memory
  private last: Memory[] = []
  private step = 0

  private constructor(first: Memory) {
    this.first = first
  }
  static async start(features: Features, found: Found) {
    return new Tracker(await remember(features, found, 0, true))
  }

  async next(features: Features): Promise<Found> {
    this.step++
    const recent = this.last.slice(0, RECENT)
    const blocks = [{ memory: this.first, row: 6 }, ...recent.toReversed().map(memory => ({ memory, row: this.step - memory.step - 1 }))]
    const spatial = new Float32Array(blocks.length * CELLS * 64)
    const places = new Float32Array(spatial.length)
    blocks.forEach(({ memory, row }, b) => {
      spatial.set(memory.tokens, b * CELLS * 64)
      for (let i = 0; i < CELLS * 64; i++) places[b * CELLS * 64 + i] = memory.places[i] + time[row * 64 + (i & 63)]
    })
    // Every pointer is cut into four short ones.
    const pointers = [this.first, ...this.last]
    const names = new Float32Array(pointers.length * 256)
    const namePlaces = new Float32Array(names.length)
    pointers.forEach((m, p) => {
      names.set(m.pointer, p * 256)
      const place = pointerPlace(this.step - m.step)
      for (let k = 0; k < 4; k++) namePlaces.set(place, p * 256 + k * 64)
    })
    const f32 = (data: Float32Array, dims: number[]) => new ort.Tensor('float32', data, dims)
    const out = await (await session('memory_attention')).run({
      current_vision_features: f32(flip(features.feats2.data as Float32Array), [CELLS, 1, 256]),
      current_vision_position_embeddings: f32(flip(features.pos2.data as Float32Array), [CELLS, 1, 256]),
      spatial_memory: f32(spatial, [blocks.length * CELLS, 1, 64]), spatial_memory_position_embeddings: f32(places, [blocks.length * CELLS, 1, 64]),
      pointer_memory: f32(names, [pointers.length * 4, 1, 64]), pointer_memory_position_embeddings: f32(namePlaces, [pointers.length * 4, 1, 64]),
    })
    const middle = f32(flip(out.conditioned_features.data as Float32Array, true), [1, 256, 64, 64])
    const found = await decode(features, middle, [])
    this.last = [await remember(features, found, this.step, false), ...this.last].slice(0, POINTERS)
    return found
  }
}

async function remember(features: Features, found: Found, step: number, clicked: boolean): Promise<Memory> {
  const out = await (await session('memory_encoder')).run({
    vision_features: features.feats2, pred_masks_high_res: found.high,
    object_score_logits: new ort.Tensor('float32', Float32Array.of(found.score), [1, 1]), is_mask_from_pts: new ort.Tensor('bool', Uint8Array.of(Number(clicked)), [1]),
  })
  return { tokens: out.memory_tokens.data as Float32Array, places: out.memory_pos_enc.data as Float32Array, pointer: found.pointer, step }
}
