const two = (n: number) => String(n).padStart(2, '0')

/** 0:07, 1:24, 1:02:03. Minutes first: a leading "00:" makes people read minutes as hours. */
export function clock(t: number) {
  const s = Math.floor(t + 1e-6)
  const h = Math.floor(s / 3600)
  return `${h ? `${h}:${two(Math.floor(s / 60) % 60)}` : Math.floor(s / 60)}:${two(s % 60)}`
}

/** The same with hundredths, enough to tell two frames apart even at 60 frames per second. */
export function exactClock(t: number, mark = '.') {
  const all = Math.round(t * 100)
  return `${clock(Math.floor(all / 100))}${mark}${two(all % 100)}`
}
