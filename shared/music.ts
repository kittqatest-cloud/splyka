import type { AutoStyle } from './auto.ts'

/** Music that comes with the program, see assets/music. `main` is the second where the full part begins. */
export interface Tune {
  id: string
  style: AutoStyle
  name: string
  bpm: number
  main: number
  /** The first beat, when it is not at the very start. */
  first?: number
}
export const TUNES: Tune[] = [
  { id: 'phonk', style: 'dynamic', name: 'Фонк', bpm: 140, main: 27.41, first: 0.415 },
  { id: 'house', style: 'dynamic', name: 'Slap house', bpm: 124, main: 15.5, first: 0.015 },
  { id: 'morning', style: 'warm', name: 'Утро', bpm: 92, main: 5.217 },
  { id: 'yard', style: 'warm', name: 'Двор', bpm: 108, main: 8.889 },
  { id: 'horizon', style: 'cinema', name: 'Горизонт', bpm: 72, main: 6.667 },
  { id: 'road', style: 'cinema', name: 'Дорога', bpm: 88, main: 10.909 },
  { id: 'talk', style: 'story', name: 'Разговор', bpm: 84, main: 5.714 },
  { id: 'air', style: 'story', name: 'Воздух', bpm: 96, main: 5 },
]
