// Plays the sound of the preview from short pieces that are put on the clock of the sound card in advance.
// A media element on a phone starts, stops and jumps by itself while pictures are drawn; pieces placed in advance do not.
import type { MediaClip } from '../../shared/types.ts'

/** Seconds in one piece, the same on the server. */
const PIECE = 5
/** How far ahead pieces are loaded and placed. */
const AHEAD = 7
/** Pieces kept in memory, about a megabyte and a half each. */
const KEPT = 24
/** Difference between the clocks of the picture and of the sound that is worth starting again. */
const SLIP = 0.06

export interface Heard {
  clip: MediaClip
  /** Address of the pieces without their number. */
  url: string
  /** The clip is heard from and until these moments of the project. */
  from: number
  to: number
  level: number
}
interface Voice {
  node: AudioBufferSourceNode
  clip: string
}

/** Sound at a changed speed has to keep its pitch, which only media elements can do. */
export const playsInPieces = (clip: MediaClip) => clip.kind !== 'image' && clip.speed === 1 && !clip.curve?.length

export class Sound {
  private pieces = new Map<string, AudioBuffer | 'loading' | 'failed'>()
  private voices = new Map<string, Voice>()
  private gains = new Map<string, GainNode>()
  /** Moment of the sound clock at which the project begins. */
  private base = 0

  /** True when nothing has to be waited for at this moment. */
  ready = (heard: Heard[], t: number) => heard.every(h => t < h.from || t >= h.to || this.pieces.get(this.address(h, this.number(h, t))) !== 'loading')

  private number = ({ clip }: Heard, t: number) => Math.max(0, Math.floor((clip.offset + t - clip.start) / PIECE + 1e-6))
  private address = (h: Heard, n: number) => `${h.url}/${n}`

  private load(ctx: AudioContext, address: string) {
    const known = this.pieces.get(address)
    if (known) {
      // The one that was used last goes to the end of the queue.
      this.pieces.delete(address)
      this.pieces.set(address, known)
      return known instanceof AudioBuffer ? known : null
    }
    this.pieces.set(address, 'loading')
    fetch(address).then(async res => {
      if (!res.ok) throw new Error(String(res.status))
      const data = new Int16Array(await res.arrayBuffer())
      const buffer = ctx.createBuffer(2, Math.max(1, data.length >> 1), 44100)
      for (const side of [0, 1]) {
        const out = buffer.getChannelData(side)
        for (let i = 0; i < out.length; i++) out[i] = (data[i * 2 + side] ?? 0) / 32768
      }
      this.pieces.set(address, buffer)
      for (const old of this.pieces.keys()) {
        if (this.pieces.size <= KEPT) break
        this.pieces.delete(old)
      }
    }).catch(() => {
      this.pieces.set(address, 'failed')
      setTimeout(() => this.pieces.delete(address), 3000)
    })
    return null
  }

  /** Loads what is heard next. While the project plays, also puts it on the clock. Returns how far the picture is ahead of the sound, in seconds. */
  sync(ctx: AudioContext, heard: Heard[], t: number, playing: boolean): number {
    const sounding = playing && ctx.state === 'running'
    let slip = sounding ? t - (ctx.currentTime - this.base) : 0
    if (!sounding || Math.abs(slip) > SLIP) {
      this.stop(ctx)
      this.base = ctx.currentTime - t
      slip = 0
    }
    const wanted = new Set<string>()
    for (const h of heard) {
      const { clip, from, to } = h
      if (to <= t || from > t + AHEAD) continue
      const origin = clip.start - clip.offset
      for (let n = this.number(h, Math.max(t, from)); origin + n * PIECE < Math.min(to, t + AHEAD); n++) {
        const address = this.address(h, n)
        const key = `${clip.id} ${address} ${origin.toFixed(4)} ${from.toFixed(3)} ${to.toFixed(3)}`
        wanted.add(key)
        const buffer = this.load(ctx, address)
        if (!sounding || !buffer || this.voices.has(key)) continue
        const begin = origin + n * PIECE
        const now = ctx.currentTime - this.base
        const start = Math.max(begin, from, now + 0.01)
        const end = Math.min(begin + buffer.duration, to)
        if (start > now + 0.011 ? end <= start : end <= start + 0.02) continue
        const node = new AudioBufferSourceNode(ctx, { buffer })
        node.connect(this.gain(ctx, h))
        // Without a length the piece ends on its last sample, and the next one follows without a gap.
        if (end < begin + buffer.duration - 1e-4) node.start(this.base + start, start - begin, end - start)
        else node.start(this.base + start, start - begin)
        this.voices.set(key, { node, clip: clip.id })
      }
      if (sounding) this.gains.get(clip.id)?.gain.setTargetAtTime(h.level, ctx.currentTime, 0.012)
    }
    for (const [key, { node }] of this.voices) if (!wanted.has(key)) {
      node.stop()
      this.voices.delete(key)
    }
    for (const [id, gain] of this.gains) if (!heard.some(h => h.clip.id === id)) {
      gain.disconnect()
      this.gains.delete(id)
    }
    return slip
  }

  private gain(ctx: AudioContext, { clip, level }: Heard) {
    let gain = this.gains.get(clip.id)
    if (!gain) {
      gain = new GainNode(ctx, { gain: level })
      gain.connect(ctx.destination)
      this.gains.set(clip.id, gain)
    }
    return gain
  }

  /** Goes silent within a few milliseconds: a sound cut off at once clicks. */
  stop(ctx: AudioContext) {
    if (!this.voices.size) return
    for (const gain of this.gains.values()) gain.gain.setTargetAtTime(0, ctx.currentTime, 0.004)
    for (const { node } of this.voices.values()) node.stop(ctx.currentTime + 0.03)
    this.voices.clear()
    this.gains.clear()
  }
}
