import type { Grade, Mask, MaskShape, TextStyle, Transform, TransitionType } from '../shared/types.ts'

export const baseTransform = (): Transform => ({ x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 })

export const baseStyle: TextStyle = {
  font: 'Golos Text', weight: 700, italic: false, uppercase: false, size: 0.075, color: '#ffffff',
  strokeColor: '#000000', strokeWidth: 0, shadow: 0.35, boxColor: '#000000', boxOpacity: 0, align: 'center',
  letterSpacing: 0, lineHeight: 1.2, maxWidth: 0.84, activeWord: 'none', activeColor: '#ffd24a', animation: 'none',
}

const preset = (name: string, style: Partial<TextStyle>) => ({ name, style: { ...baseStyle, ...style } })

export const TITLE_PRESETS = [
  preset('Заголовок', { size: 0.13, weight: 800, font: 'Montserrat', animation: 'rise' }),
  preset('Текст', { size: 0.065, weight: 500 }),
  preset('Афиша', { size: 0.15, font: 'Oswald', uppercase: true, letterSpacing: 0.04, animation: 'fade' }),
  preset('Крупный', { size: 0.24, font: 'Sofia Sans Extra Condensed', weight: 800, lineHeight: 0.95, shadow: 0.5, animation: 'pop' }),
  preset('Плакат', { size: 0.1, font: 'Unbounded', weight: 800, color: '#141414', shadow: 0, boxColor: '#f2b63c', boxOpacity: 1, animation: 'pop' }),
  preset('Цитата', { size: 0.075, font: 'Lora', weight: 500, italic: true }),
  preset('От руки', { size: 0.13, font: 'Caveat', color: '#ffe9b8', animation: 'type' }),
]

export const CAPTION_PRESETS = [
  preset('Чистый', { size: 0.062, shadow: 0.6 }),
  preset('Контур', { size: 0.085, font: 'Rubik', weight: 900, uppercase: true, strokeWidth: 0.16, shadow: 0, activeWord: 'color', activeColor: '#ffd93b', animation: 'pop' }),
  preset('Вспышка', { size: 0.105, font: 'Sofia Sans Extra Condensed', weight: 800, lineHeight: 1.02, shadow: 0.7, activeWord: 'light', activeColor: '#f5b83d' }),
  preset('Маркер', { size: 0.075, font: 'Montserrat', weight: 800, shadow: 0.3, activeWord: 'box', activeColor: '#e4572e' }),
  preset('Плашка', { size: 0.055, weight: 500, shadow: 0, boxOpacity: 0.72 }),
  preset('Накопление', { size: 0.08, font: 'Montserrat', weight: 800, shadow: 0.5, activeWord: 'reveal' }),
  preset('Светлая', { size: 0.058, color: '#1b1b1b', shadow: 0, boxColor: '#ffffff', boxOpacity: 1, activeWord: 'color', activeColor: '#c2410c' }),
]

export const plainGrade = (): Grade => ({
  exposure: 0, contrast: 0, highlights: 0, shadows: 0, saturation: 0, temperature: 0, tint: 0, fade: 0, split: 0, sharpen: 0, vignette: 0,
})
const look = (name: string, change: Partial<Grade>) => ({ name, grade: { ...plainGrade(), ...change } })
export const LOOKS = [
  look('Без цвета', {}),
  look('Сочный', { contrast: 0.3, saturation: 0.35, shadows: 0.1, sharpen: 0.2 }),
  look('Кино', { split: 0.75, contrast: 0.35, saturation: -0.1, vignette: 0.3 }),
  look('Закат', { temperature: 0.55, tint: 0.12, exposure: 0.05, saturation: 0.15, vignette: 0.2 }),
  look('Мороз', { temperature: -0.5, contrast: 0.2, saturation: -0.25, highlights: 0.2 }),
  look('Старая плёнка', { fade: 0.65, temperature: 0.25, saturation: -0.3, contrast: 0.15, vignette: 0.35 }),
  look('Пастель', { exposure: 0.15, contrast: -0.3, saturation: -0.15, shadows: 0.35, fade: 0.2 }),
  look('Ч/б', { saturation: -1, contrast: 0.45, vignette: 0.25 }),
  look('Ночь', { exposure: -0.35, temperature: -0.35, saturation: -0.35, contrast: 0.2, vignette: 0.5 }),
]

export const MASK_NAMES: Record<MaskShape, string> = { rect: 'Прямоугольник', ellipse: 'Овал', line: 'Половина', band: 'Полоса', heart: 'Сердце', star: 'Звезда' }
export const newMask = (shape: MaskShape): Mask => ({ shape, x: 0, y: 0, width: 0.6, height: shape === 'band' ? 0.4 : 0.8, rotation: 0, feather: 0, round: 0, invert: false })

/** Pairs of a share of the clip and a speed. */
export const SPEED_CURVES: { name: string; points: [number, number][] }[] = [
  { name: 'Замедлить середину', points: [[0, 1.6], [0.35, 1.6], [0.45, 0.4], [0.58, 0.4], [0.68, 1.6], [1, 1.6]] },
  { name: 'Рывок', points: [[0, 1], [0.35, 1], [0.45, 4], [0.55, 4], [0.65, 1], [1, 1]] },
  { name: 'Разгон', points: [[0, 0.5], [0.5, 0.9], [1, 3]] },
  { name: 'Торможение', points: [[0, 3], [0.5, 0.9], [1, 0.5]] },
  { name: 'Волны', points: [[0, 0.6], [0.25, 2.5], [0.5, 0.6], [0.75, 2.5], [1, 0.6]] },
]

export const TRANSITIONS: [TransitionType, string][] = [
  ['dissolve', 'Растворение'], ['black', 'Через чёрный'], ['white', 'Вспышка'], ['slide', 'Сдвиг'], ['wipe', 'Шторка'], ['circle', 'Круг'], ['zoom', 'Наезд'], ['blur', 'Размытие'],
]
