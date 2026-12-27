/** Reads a 3D colour table in the .cube format. */
export function readCube(text: string): { size: number; data: Float32Array } {
  let size = 0
  let low = [0, 0, 0]
  let high = [1, 1, 1]
  const values: number[] = []
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const parts = line.split(/\s+/)
    if (parts[0] === 'LUT_3D_SIZE') size = Number(parts[1])
    else if (parts[0] === 'DOMAIN_MIN') low = parts.slice(1, 4).map(Number)
    else if (parts[0] === 'DOMAIN_MAX') high = parts.slice(1, 4).map(Number)
    else if (/^[-+.\d]/.test(line) && parts.length >= 3) values.push(Number(parts[0]), Number(parts[1]), Number(parts[2]))
  }
  if (!(size >= 2 && size <= 129) || values.length !== size ** 3 * 3 || values.some(v => !Number.isFinite(v))) throw new Error('Bad .cube file')
  if (low.some(v => v !== 0) || high.some(v => v !== 1)) throw new Error('Unusual domain')
  return { size, data: Float32Array.from(values) }
}
