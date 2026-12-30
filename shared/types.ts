import type { AutoWish } from './auto.ts'
// Data model shared by the server and the editor. All times are seconds.

export type Aspect = '16:9' | '9:16' | '1:1' | '4:5'

/** Versions of a file made by the editor: picture without background, voice without noise, voice with studio sound, camera path, song without music and music without the voice. */
export type Derived = 'cutout' | 'clean' | 'studio' | 'motion' | 'vocals' | 'music'
export type SoundVersion = Exclude<Derived, 'cutout' | 'motion'>
export interface DerivedState {
  status: 'processing' | 'ready' | 'error'
  progress: number
  error?: string
}

export interface Media {
  id: string
  name: string
  kind: 'video' | 'audio' | 'image'
  status: 'processing' | 'ready' | 'error'
  /** 0..1 while processing. */
  progress: number
  error?: string
  duration: number
  width: number
  height: number
  fps: number
  hasAudio: boolean
  /** File inside the media folder that the browser plays and the export reads. */
  file: string
  /** Seconds between two frames of the thumbnail strip. */
  thumbStep?: number
  thumbCount?: number
  derived?: Partial<Record<Derived, DerivedState>>
  /** The imported file shares its bytes with the original on disk, so it takes no extra space. */
  linked?: boolean
  /** The picture has see-through parts. */
  alpha?: boolean
  /** What is said in the file has been written down (see Transcript). */
  spoken?: boolean
  /** The file this copy was made from (cut out, enlarged, smooth), and the moment in it where the copy starts. */
  origin?: { id: string; from: number }
  /** Quick check sum that finds a second import of the same file. */
  fingerprint?: string
}

export interface ImportResult {
  media: Media
  /** The same file was already in the library, nothing was added. */
  existed: boolean
  /** Bytes the import has added to the disk. */
  copied: number
}

export interface StorageItem {
  id: string
  name: string
  kind: Media['kind']
  /** Bytes that deleting the item gives back. */
  size: number
  linked: boolean
  projects: string[]
}

export interface StorageReport {
  free: number
  items: StorageItem[]
  trash: number
  exports: number
  /** Where the finished videos are. */
  folder: string
}

export interface Voice {
  id: string
  name: string
}

/** x and y are offsets from the frame centre as a share of the frame width and height. */
export interface Transform {
  x: number
  y: number
  scale: number
  rotation: number
  opacity: number
}

/** How a value moves from this key to the next one. */
export type Ease = 'smooth' | 'linear' | 'hold'
export interface Key {
  /** Seconds from the start of the clip. Keys may lie outside the clip: a cut or a trim keeps them, so the motion does not change. */
  t: number
  v: number
  ease: Ease
}
export type Animated = keyof Transform | 'volume'

/** Path of the camera, one step per frame: shift x and y in picture widths, turn in radians, logarithm of the zoom. */
export interface Motion {
  fps: number
  /** Height of the picture divided by its width. */
  ratio: number
  path: number[]
}

/** Where a chosen object is in the picture. */
export interface Tracking {
  id: string
  /** Moment of the source file for the first box, and seconds between boxes. */
  from: number
  step: number
  /** Four numbers per box: centre x and y, width and height, as shares of the picture. The centre of the picture is 0. */
  boxes: number[]
  /** Width of the picture divided by its height. */
  aspect: number
  /** Seconds in which the object was not found. */
  lost: number
  /** Moments of the source file where the shot changes. The path is not smoothed across them. */
  shots?: number[]
}

export interface TrackJob {
  id: string
  status: 'running' | 'done' | 'error'
  progress: number
  error?: string
  result?: Tracking
}

/** Covers the tracked object. Size 1 is the box itself. */
export interface Cover {
  kind: 'blur' | 'mosaic'
  shape: 'ellipse' | 'rect'
  size: number
  strength: number
}

/** The place of the clip counts from the tracked object instead of the centre of the frame, in shares of the shorter side of the frame. */
export interface Follow {
  /** Id of the tracking. */
  id: string
  /** Width of the object, as a share of the shorter side of the frame, at which the clip keeps its own size. Without it the size does not change. */
  size?: number
}

interface ClipBase {
  id: string
  start: number
  duration: number
  transform: Transform
  fadeIn: number
  fadeOut: number
  /** A property that has keys ignores its fixed value. */
  keys?: Partial<Record<Animated, Key[]>>
  follow?: Follow
}

/** Speed at a moment of the source file. Between points it changes evenly, beyond the last ones it stays the same. */
export interface SpeedPoint {
  s: number
  v: number
}

export type MaskShape = 'rect' | 'ellipse' | 'line' | 'band' | 'heart' | 'star'
/** Position and size are shares of the picture, the centre is 0. */
export interface Mask {
  shape: MaskShape
  x: number
  y: number
  width: number
  height: number
  rotation: number
  feather: number
  round: number
  invert: boolean
}

/** Colour settings. Zero changes nothing; the first seven go from -1 to 1, the rest from 0 to 1. */
export interface Grade {
  exposure: number
  contrast: number
  highlights: number
  shadows: number
  saturation: number
  temperature: number
  tint: number
  fade: number
  split: number
  sharpen: number
  vignette: number
}

/** Parts of the picture that are cut off, as shares of its width and height. */
export interface Crop {
  left: number
  top: number
  right: number
  bottom: number
}

/** Colour that becomes see-through. `range` is how far from it a colour may be, `soft` the width of the edge. */
export interface ChromaKey {
  color: string
  range: number
  soft: number
}

/** Colour table from a .cube file. */
export interface Lut {
  id: string
  name: string
  strength: number
}

export type EffectKind = 'grain' | 'split' | 'glitch' | 'vhs' | 'pixels' | 'blur' | 'shake'
export interface Effect {
  kind: EffectKind
  amount: number
}

export type TransitionType = 'dissolve' | 'black' | 'white' | 'slide' | 'wipe' | 'circle' | 'zoom' | 'blur'
export type Direction = 'left' | 'right' | 'up' | 'down'
export interface Transition {
  type: TransitionType
  duration: number
  direction: Direction
}

export interface MediaClip extends ClipBase {
  type: 'media'
  mediaId: string
  kind: 'video' | 'audio' | 'image'
  /** Offset in the source file where the clip starts. */
  offset: number
  speed: number
  volume: number
  fit: 'contain' | 'cover'
  flipX: boolean
  cutout?: boolean
  voice?: SoundVersion
  /** Loudness while somebody speaks on the other clips, 0..1. */
  duck?: number
  crop?: Crop
  key?: ChromaKey
  lut?: Lut
  effect?: Effect
  /** Replaces the constant speed. */
  curve?: SpeedPoint[]
  mask?: Mask
  color?: Grade
  /** Change from the previous clip. Works while the two clips touch. */
  transition?: Transition
  /** Strength of the camera smoothing, 0..1. */
  steady?: number
  tracking?: Tracking
  cover?: Cover
  /** Keeps the tracked object where the clip has its centre. */
  centred?: boolean
  /** Better copy of the file that is being made: enlarged, with more frames, or with one object only. It takes the place of the file when it is ready. */
  larger?: { mediaId: string; from: number; how?: 'smooth' | 'object' }
}

export interface Word {
  text: string
  /** Relative to the start of the clip. */
  start: number
  end: number
}

/** `light`: words that are still to come are dim, the one that sounds is coloured, the spoken ones stay bright. */
export type ActiveWord = 'none' | 'color' | 'box' | 'reveal' | 'light'
export type TextAnimation = 'none' | 'fade' | 'pop' | 'rise' | 'type'

export interface TextStyle {
  font: string
  weight: number
  italic: boolean
  uppercase: boolean
  /** Share of the shorter side of the frame. */
  size: number
  color: string
  strokeColor: string
  /** Share of the font size. */
  strokeWidth: number
  shadow: number
  boxColor: string
  boxOpacity: number
  align: 'left' | 'center' | 'right'
  letterSpacing: number
  lineHeight: number
  /** Share of the frame width. */
  maxWidth: number
  activeWord: ActiveWord
  activeColor: string
  animation: TextAnimation
}

export interface TextClip extends ClipBase {
  type: 'text'
  text: string
  style: TextStyle
  /** Set on captions, where every word has its own time. */
  words?: Word[]
}

export type Clip = MediaClip | TextClip

export interface Track {
  id: string
  kind: 'video' | 'audio' | 'text'
  name: string
  muted: boolean
  hidden: boolean
  /** Nothing on the track can be changed by accident. */
  locked?: boolean
  /** Style and position changes apply to every clip of a captions track. */
  captions?: boolean
  clips: Clip[]
}

export interface Project {
  id: string
  name: string
  aspect: Aspect
  fps: number
  background: string
  /** The empty part of the frame shows the picture itself, blurred. */
  backdrop?: 'blur'
  /** Moments marked by the user or found in the music. */
  markers?: number[]
  /** Made by the automatic edit out of this wish. `done` once the user goes on by hand. */
  auto?: AutoWish & { done?: boolean }
  /** The finished video gets the loudness that social networks expect. */
  loud?: boolean
  /** The first track is drawn on top. */
  tracks: Track[]
  createdAt: number
  updatedAt: number
}

export interface ProjectSummary {
  id: string
  name: string
  aspect: Aspect
  duration: number
  updatedAt: number
  cover: boolean
}

export interface Transcript {
  language: string
  words: Word[]
}

export interface TranscribeJob {
  id: string
  status: 'running' | 'done' | 'error'
  progress: number
  stage: string
  error?: string
  /** The part to download before trying again. */
  need?: ModelId
  result?: Transcript
}

/** A part of the program that is downloaded when it is needed. */
export type ModelId = 'ffmpeg' | 'captions' | 'languages' | 'cutout' | 'voice' | 'track' | 'enlarge' | 'smooth' | 'speech' | 'object' | 'stems'
export interface ModelState {
  id: ModelId
  name: string
  /** Megabytes. */
  size: number
  status: 'none' | 'loading' | 'ready' | 'error'
  progress: number
  error?: string
}

export interface PhoneAccess {
  on: boolean
  port: number
  /** One-time code. */
  code: string
  /** Addresses of this computer in the home network, the most likely first. */
  addresses: { name: string; address: string }[]
  /** The access opens by itself when the program starts. */
  always: boolean
  /** How many phones have been let in. */
  phones: number
  /** A phone was here within the last minute. */
  seen: boolean
}
export interface RenderOptions {
  shortSide: number
  fps: number
  quality: 'small' | 'good' | 'best'
  codec: 'avc' | 'hevc'
}
/** Export that this computer does for a phone. */
export interface RenderJob {
  id: string
  status: 'running' | 'done' | 'error'
  progress: number
  stage: string
  error?: string
  result?: { file: string; size: number; width: number; height: number; folder: string }
}

/** What the picture of a file is like, one number for every look. */
export interface Look {
  /** Seconds between two looks. */
  step: number
  /** Edges against contrast, about 0.2 when blurred and above 1 when crisp. */
  sharp: number[]
  /** Mean lightness from 0 to 1. */
  light: number[]
  motion: number[]
  /** Share of the picture taken by people, the middle of the most visible one and the top of the head, from the top left corner. */
  people: number[]
  x: number[]
  y: number[]
  /** How much of all the people fits into a tall frame around that one, from 0 to 1. */
  held: number[]
  /** Moments where the shot changes. */
  shots: number[]
  /** Shares of 64 colours over the whole file. Two files of one scene have almost the same. */
  colours: number[]
  /** 64 zeros and ones; close for pictures that look almost the same. */
  hash: string
}
export interface Beats {
  bpm: number
  /** Seconds of the file. */
  beats: number[]
}
