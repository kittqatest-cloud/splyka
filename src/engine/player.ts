// Plays the project on a canvas. Every clip near the playhead gets its own media element.
import { clamp, clipEnd, handles, isShown, projectDuration, soundLevel, sourceTime, speedAt } from '../../shared/timeline.ts'
import type { Clip, Media, MediaClip, Project } from '../../shared/types.ts'
import { mediaUrl } from '../api.ts'
import { loadLuts } from '../luts.ts'
import { pictureUrl, soundPieces, soundUrl } from '../parts.ts'
import { duckAt, prepareDuck } from '../sound.ts'
import { drawFrame, type Source } from './compositor.ts'
import { playsInPieces, Sound, type Heard } from './sound.ts'
import { loadMotion } from './steady.ts'

const AHEAD = 2.5
/** Keeps rounding from showing the previous frame. The export uses the same shift. */
const NUDGE = 0.002

/** Phones let a page play sound only in elements that were touched during a tap, so these are made in advance and used again. */
const touch = matchMedia('(pointer: coarse)').matches
const POOL = { video: 6, audio: 4 }
/** After this many seconds the project goes on even if a file has not loaded yet. */
const PATIENCE = 2.5
/** A phone runs out of memory on a pile of large photos, so the preview there takes smaller ones. */
const SCREEN = 1600

interface Slot {
  el: HTMLVideoElement | HTMLAudioElement
  /** Only for sound that does not play in pieces. */
  gain: GainNode | null
  url: string
  /** Seek requested while the previous one is still running. */
  wanted: number | null
}

export class Player {
  time = 0
  playing = false
  /** While a voice is being recorded the project plays without sound, otherwise the microphone would hear it. */
  silent = false
  /** Grows when a file has loaded, so the page knows to look at the sizes again. */
  loads = 0
  private project: Project | null = null
  private media: Media[] = []
  private canvas: HTMLCanvasElement | null = null
  private audio: AudioContext | null = null
  private slots = new Map<string, Slot>()
  private images = new Map<string, HTMLImageElement>()
  private listeners = new Set<() => void>()
  private pool: Record<'video' | 'audio', (HTMLVideoElement | HTMLAudioElement)[]> = { video: [], audio: [] }
  private outlets = new WeakMap<HTMLMediaElement, MediaElementAudioSourceNode>()
  private unlocked = !touch
  private anchor = 0
  private startedAt = 0
  /** The files for the first moment have arrived and the clock runs. */
  private begun = false
  private sound = new Sound()
  private heard: Heard[] = []
  private frame = 0

  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }
  getTime = () => this.time
  getPlaying = () => this.playing
  getLoads = () => this.loads
  private loaded = () => {
    this.loads++
    if (!this.playing) this.draw()
    this.emit()
  }
  private emit = () => this.listeners.forEach(fn => fn())

  attach(canvas: HTMLCanvasElement | null) {
    this.canvas = canvas
    this.draw()
  }

  setProject(project: Project | null, media: Media[]) {
    this.media = media
    if (project?.id !== this.project?.id) {
      this.pause()
      this.time = 0
      for (const id of [...this.slots.keys()]) this.release(id)
      this.images.clear()
    }
    this.project = project
    if (!project) return
    const clips = project.tracks.flatMap(t => t.clips.filter((c): c is MediaClip => c.type === 'media'))
    void loadMotion(clips, media).then(fresh => fresh && this.loaded())
    void loadLuts(clips).then(fresh => fresh && this.loaded())
    prepareDuck(project, media)
    const end = projectDuration(project)
    if (this.time > end) this.time = end
    if (!this.playing) this.sync()
    this.draw()
    this.emit()
  }

  seek(t: number) {
    if (!this.project) return
    this.time = clamp(t, 0, projectDuration(this.project))
    this.startedAt = performance.now()
    this.begun = false
    this.anchor = this.startedAt - this.time * 1000
    this.sync(true)
    this.draw()
    this.emit()
  }

  toggle = () => (this.playing ? this.pause() : this.play())

  play() {
    if (!this.project || this.playing) return
    const end = projectDuration(this.project)
    if (end === 0) return
    if (this.time >= end - 0.02) this.time = 0
    void this.context().resume()
    this.unlock()
    this.playing = true
    this.startedAt = performance.now()
    this.begun = false
    this.anchor = this.startedAt - this.time * 1000
    this.sync(true)
    this.frame = requestAnimationFrame(this.tick)
    this.emit()
  }

  pause() {
    if (!this.playing) return
    this.playing = false
    cancelAnimationFrame(this.frame)
    for (const slot of this.slots.values()) slot.el.pause()
    this.sound.stop(this.context())
    this.sync(true)
    this.emit()
  }

  private context() {
    if (!this.audio) {
      // Otherwise the silent switch of an iPhone turns the preview off.
      const session = (navigator as { audioSession?: { type: string } }).audioSession
      if (touch && session) session.type = 'playback'
      this.audio = new AudioContext()
    }
    return this.audio
  }

  private tick = () => {
    if (!this.playing || !this.project) return
    const now = performance.now()
    // The clock waits for the files only at the beginning. Later a late picture must not stop the music.
    this.begun ||= now - this.startedAt > PATIENCE * 1000 || (!this.late() && (!this.heard.length || (this.audio?.state === 'running' && this.sound.ready(this.heard, this.time))))
    if (this.begun) this.time = (now - this.anchor) / 1000
    else this.anchor = now - this.time * 1000
    const end = projectDuration(this.project)
    if (this.time >= end) {
      this.time = end
      this.pause()
      return
    }
    this.sync()
    this.draw()
    this.emit()
    this.frame = requestAnimationFrame(this.tick)
  }

  /** A video that should be on screen has no picture yet. */
  private late = () => this.activeMedia().some(c => {
    const el = c.kind === 'video' && this.slots.get(c.id)?.el
    return el && !el.error && el.readyState < 2
  })

  private activeMedia() {
    return this.project!.tracks.flatMap(t => (t.hidden ? [] : t.clips.filter((c): c is MediaClip => c.type === 'media' && isShown(t, c, this.time))))
  }

  private slot(key: string, tag: 'video' | 'audio', url: string, loud: boolean): Slot {
    const old = this.slots.get(key)
    if (old?.url === url && !!old.gain === loud) return old
    this.release(key)
    const el = this.pool[tag].pop() ?? this.make(tag)
    el.src = url
    const gain = loud ? this.context().createGain() : null
    el.muted = !loud
    if (gain) this.outlet(el).connect(gain).connect(this.context().destination)
    const slot: Slot = { el, gain, url, wanted: null }
    el.onseeked = () => {
      if (slot.wanted !== null) {
        const next = slot.wanted
        slot.wanted = null
        el.currentTime = next
      } else if (!this.playing) this.draw()
    }
    el.onloadeddata = this.loaded
    this.slots.set(key, slot)
    return slot
  }

  private make(tag: 'video' | 'audio') {
    const el = document.createElement(tag)
    el.preload = 'auto'
    if (el instanceof HTMLVideoElement) el.playsInline = true
    return el
  }

  private outlet(el: HTMLVideoElement | HTMLAudioElement) {
    let outlet = this.outlets.get(el)
    if (!outlet) this.outlets.set(el, (outlet = this.context().createMediaElementSource(el)))
    return outlet
  }

  /** Called from a tap. The elements in use are unlocked together with the spare ones. */
  private unlock() {
    if (this.unlocked) return
    this.unlocked = true
    for (const slot of this.slots.values()) void slot.el.play().then(() => slot.el.paused || this.playing || slot.el.pause(), () => {})
    for (const tag of ['video', 'audio'] as const) while (this.pool[tag].length < POOL[tag]) {
      const el = this.make(tag)
      el.load()
      this.pool[tag].push(el)
    }
  }

  private release(id: string) {
    const slot = this.slots.get(id)
    if (!slot) return
    slot.el.pause()
    slot.el.removeAttribute('src')
    slot.el.load()
    slot.gain?.disconnect()
    this.outlets.get(slot.el)?.disconnect()
    slot.el.onseeked = slot.el.onloadeddata = null
    if (touch) this.pool[slot.el instanceof HTMLVideoElement ? 'video' : 'audio'].push(slot.el)
    this.slots.delete(id)
  }

  private place(slot: Slot, t: number, tolerance: number) {
    if (Math.abs(slot.el.currentTime - t) <= tolerance && slot.wanted === null) return
    if (slot.el.seeking) slot.wanted = t
    else slot.el.currentTime = t
  }

  /** Brings the media elements in line with the playhead. */
  private sync(exact = false) {
    const t = this.time
    const keep = new Set<string>()
    this.heard = []
    for (const track of this.project?.tracks ?? []) {
      for (const clip of track.clips) {
        if (clip.type !== 'media') continue
        if (clip.kind === 'image') {
          this.image(clip)
          continue
        }
        const media = this.media.find(m => m.id === clip.mediaId)
        const pieces = playsInPieces(clip)
        if (pieces && media?.hasAudio && media.status === 'ready') {
          const { before, after } = handles(track, clip)
          const level = track.muted || this.silent ? 0 : soundLevel(track, clip, clamp(t, clip.start - before, clipEnd(clip) + after)) * duckAt(this.project!, clip, t)
          this.heard.push({ clip, url: soundPieces(clip, media), from: Math.max(clip.start - before, clip.start - clip.offset), to: clipEnd(clip) + after, level })
        }
        const near = clip.start < t + AHEAD && clip.start + clip.duration > t - 0.5
        if (!near) continue
        const active = isShown(track, clip, t)
        // A transition may need frames before the file begins or after it ends. Then the edge frame stays.
        const last = Math.max(0, (media?.duration ?? Infinity) - 0.04)
        const wanted = sourceTime(clip, t)
        const source = clamp(wanted + NUDGE, 0, last)
        const frozen = Math.abs(source - wanted) > 0.05
        const sound = soundUrl(clip, media)
        // A processed picture has no sound and processed sound has no picture, so such a clip gets two elements.
        const picture = clip.kind === 'video' ? pictureUrl(clip, media) : null
        const parts = [
          ...(picture ? [{ key: clip.id, slot: this.slot(clip.id, 'video', picture, picture === sound && !pieces) }] : []),
          ...(!pieces && picture !== sound && (!media || media.hasAudio) ? [{ key: `${clip.id}:sound`, slot: this.slot(`${clip.id}:sound`, 'audio', sound, true) }] : []),
        ]
        for (const { key, slot } of parts) {
          keep.add(key)
          if (slot.gain) slot.gain.gain.value = active && !track.muted && !frozen && !this.silent ? soundLevel(track, clip, t) * duckAt(this.project!, clip, t) : 0
          const rate = clamp(speedAt(clip, source), 0.0625, 16)
          // On a curve the rate changes all the time. Small steps are skipped, each change costs the browser some work.
          if (Math.abs(slot.el.playbackRate / rate - 1) > (clip.curve ? 0.02 : 1e-6)) slot.el.playbackRate = rate
          if (active) {
            this.place(slot, source, this.playing && !exact && !frozen ? 0.25 : 0.001)
            if (this.playing && !frozen && slot.el.paused) slot.el.play().catch(() => {})
            if ((!this.playing || frozen) && !slot.el.paused) slot.el.pause()
          } else {
            if (!slot.el.paused) slot.el.pause()
            if (clip.start > t) this.place(slot, clamp(sourceTime(clip, clip.start - handles(track, clip).before) + NUDGE, 0, last), 0.004)
          }
        }
      }
    }
    for (const id of [...this.slots.keys()]) if (!keep.has(id)) this.release(id)
    // The clock of the picture gently follows the clock of the sound card.
    if (this.heard.length) this.anchor += this.sound.sync(this.context(), this.heard, t, this.playing && this.begun) * 20
    else if (this.audio) this.sound.stop(this.audio)
  }

  private image(clip: MediaClip) {
    const media = this.media.find(m => m.id === clip.mediaId)
    let url = pictureUrl(clip, media)
    if (touch && media && !media.alpha && Math.max(media.width, media.height) > SCREEN && url === mediaUrl(media.id)) url = mediaUrl(media.id, 'screen')
    let img = this.images.get(url)
    if (!img) {
      img = new Image()
      img.onload = this.loaded
      img.src = url
      this.images.set(url, img)
    }
    return img
  }

  sourceFor = (clip: MediaClip): Source | null => {
    if (clip.kind === 'image') {
      const img = this.image(clip)
      return img.complete && img.naturalWidth ? { image: img, width: img.naturalWidth, height: img.naturalHeight } : null
    }
    const el = this.slots.get(clip.id)?.el
    return el instanceof HTMLVideoElement && el.readyState >= 2 ? { image: el, width: el.videoWidth, height: el.videoHeight } : null
  }

  /** Frames taken for one drawing. They hold memory of the video decoder, so they are given back right after it. */
  private taken: VideoFrame[] = []

  /** The browser shows a frame a little later than the clock says. A video frame object knows its exact moment. */
  private exactSource = (clip: MediaClip): Source | null => {
    const source = this.sourceFor(clip)
    if (!source || !(source.image instanceof HTMLVideoElement) || (clip.steady === undefined && !clip.tracking)) return source
    try {
      const frame = new VideoFrame(source.image)
      this.taken.push(frame)
      return { ...source, image: frame, time: frame.timestamp / 1e6 }
    } catch {
      return { ...source, time: source.image.currentTime }
    }
  }

  draw = () => {
    if (!this.canvas || !this.project) return
    // While a seek is running the old picture stays, otherwise scrubbing would flicker. The same goes for a video that is late.
    if (this.playing && this.late()) return
    if (!this.playing) {
      const busy = (c: Clip) => {
        const el = this.slots.get(c.id)?.el
        return el instanceof HTMLVideoElement && !el.error && (el.seeking || el.readyState < 2)
      }
      if (this.activeMedia().some(busy)) return
    }
    try {
      drawFrame(this.canvas.getContext('2d', { alpha: false })!, this.canvas.width, this.canvas.height, this.project, this.time, this.exactSource)
    } finally {
      for (const frame of this.taken.splice(0)) frame.close()
    }
  }
}

export const player = new Player()
