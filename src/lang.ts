import { ENGLISH } from './english.ts'

export type Lang = 'ru' | 'en'
const KEY = 'splyka-lang'
/** Without a choice: Russian for a browser that knows Russian or Ukrainian, English for the others. */
function choose(): Lang {
  const saved = localStorage.getItem(KEY)
  if (saved === 'ru' || saved === 'en') return saved
  // Somebody who used Splyka before it knew English keeps Russian.
  if (localStorage.length) return 'ru'
  return navigator.languages.some(l => /^(ru|uk|be)\b/i.test(l)) ? 'ru' : 'en'
}
export const lang = choose()
document.documentElement.lang = lang

/** The texts are read once while the page loads, so another language needs a reload. */
export function setLang(next: Lang) {
  localStorage.setItem(KEY, next)
  location.reload()
}

/** A text of the interface in the chosen language. The Russian one is the key. */
export function tr(text: string, ...values: unknown[]): string {
  const found = lang === 'en' ? (ENGLISH[text] ?? text) : text
  return values.length ? found.replace(/\{(\d)\}/g, (_, i) => String(values[Number(i)])) : found
}

/** A number with the decimal mark of the language. */
export const decimal = (v: number, digits = 1) => (lang === 'ru' ? v.toFixed(digits).replace('.', ',') : v.toFixed(digits))
export const locale = lang === 'ru' ? 'ru' : 'en-GB'
