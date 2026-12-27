import '@fontsource/golos-text/latin-400.css'
import '@fontsource/golos-text/cyrillic-400.css'
import '@fontsource/golos-text/latin-500.css'
import '@fontsource/golos-text/cyrillic-500.css'
import '@fontsource/golos-text/latin-700.css'
import '@fontsource/golos-text/cyrillic-700.css'
import '@fontsource/montserrat/latin-500.css'
import '@fontsource/montserrat/cyrillic-500.css'
import '@fontsource/montserrat/latin-800.css'
import '@fontsource/montserrat/cyrillic-800.css'
import '@fontsource/rubik/latin-500.css'
import '@fontsource/rubik/cyrillic-500.css'
import '@fontsource/rubik/latin-900.css'
import '@fontsource/rubik/cyrillic-900.css'
import '@fontsource/oswald/latin-500.css'
import '@fontsource/oswald/cyrillic-500.css'
import '@fontsource/oswald/latin-700.css'
import '@fontsource/oswald/cyrillic-700.css'
import '@fontsource/caveat/latin-500.css'
import '@fontsource/caveat/cyrillic-500.css'
import '@fontsource/caveat/latin-700.css'
import '@fontsource/caveat/cyrillic-700.css'
import '@fontsource/unbounded/latin-500.css'
import '@fontsource/unbounded/cyrillic-500.css'
import '@fontsource/unbounded/latin-800.css'
import '@fontsource/unbounded/cyrillic-800.css'
import '@fontsource/lora/latin-500.css'
import '@fontsource/lora/cyrillic-500.css'
import '@fontsource/lora/latin-700.css'
import '@fontsource/lora/cyrillic-700.css'
import '@fontsource/sofia-sans-extra-condensed/latin-600.css'
import '@fontsource/sofia-sans-extra-condensed/latin-800.css'
import './fonts/sofia.css'
import type { TextStyle } from '../shared/types.ts'

/** Normal and bold weight of every bundled font. All of them have Cyrillic letters. */
export const FONTS: Record<string, [number, number]> = {
  'Golos Text': [500, 700],
  Montserrat: [500, 800],
  Rubik: [500, 900],
  'Sofia Sans Extra Condensed': [600, 800],
  Oswald: [500, 700],
  Unbounded: [500, 800],
  Lora: [500, 700],
  Caveat: [500, 700],
}

/** Canvas does not wait for web fonts, so they are loaded before the first draw. */
export async function loadFonts(styles: Pick<TextStyle, 'font' | 'weight'>[]) {
  const faces = new Set(styles.map(s => `${s.weight} 40px "${s.font}"`))
  await Promise.all([...faces].map(face => document.fonts.load(face, 'AaАаҐЇ1')))
}
