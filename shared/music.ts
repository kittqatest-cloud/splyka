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
  { id: 'phonk', style: 'dynamic', name: 'Фонк', bpm: 140, main: 27.415, first: 0.415 },
  { id: 'house', style: 'dynamic', name: 'Slap house', bpm: 124, main: 15.499, first: 0.015 },
  { id: 'home', style: 'warm', name: 'Фолк-поп', bpm: 94.99, main: 0.02, first: 0.02 },
  { id: 'sunday', style: 'warm', name: 'Соул-поп', bpm: 100, main: 0.58, first: 0.58 },
  { id: 'letters', style: 'warm', name: 'Тихое фортепиано', bpm: 82.06, main: 43.89, first: 0.02 },
  { id: 'rise', style: 'cinema', name: 'Вдохновение', bpm: 100, main: 36.02, first: 0.02 },
  { id: 'film', style: 'cinema', name: 'Грустное кино', bpm: 73.97, main: 20.277, first: 0.81 },
  { id: 'storm', style: 'cinema', name: 'Эпичный трейлер', bpm: 110, main: 52.404, first: 0.04 },
  { id: 'chill', style: 'story', name: 'Lofi', bpm: 85, main: 23.278, first: 0.69 },
  { id: 'open', style: 'story', name: 'Эмбиент', bpm: 90, main: 21.963, first: 0.63 },
  { id: 'idea', style: 'story', name: 'Технологии', bpm: 110, main: 0.25, first: 0.25 },
]
