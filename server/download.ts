// Downloads a file in ranges over several connections. An interrupted download continues where it stopped.
import { createHash } from 'node:crypto'
import { createReadStream, existsSync } from 'node:fs'
import { mkdir, open, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { pipeline } from 'node:stream/promises'

const CHUNK = 4 * 1024 * 1024
const CONNECTIONS = 6

interface Options {
  /** SHA-256 of the whole file. A file that does not match is removed. */
  sum: string
  signal?: AbortSignal
  /** Called with the number of bytes that have just arrived. */
  onBytes?: (bytes: number) => void
}

const wait = (ms: number) => new Promise(r => setTimeout(r, ms))

export async function sha256(path: string) {
  const hash = createHash('sha256')
  await pipeline(createReadStream(path), hash)
  return hash.digest('hex')
}

async function sizeOf(url: string, signal?: AbortSignal) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { headers: { range: 'bytes=0-0' }, signal })
      await res.arrayBuffer()
      if (!res.ok) throw new Error(`${res.status} for ${url}`)
      return Number(/\/(\d+)$/.exec(res.headers.get('content-range') ?? '')?.[1] ?? 0)
    } catch (error) {
      if (attempt === 5 || signal?.aborted) throw error
      await wait(1500 * attempt)
    }
  }
}

export async function download(url: string, target: string, { sum, signal, onBytes = () => {} }: Options) {
  if (existsSync(target)) return
  await mkdir(dirname(target), { recursive: true })
  const part = `${target}.part`
  const list = `${target}.done`
  const size = await sizeOf(url, signal)
  if (!size) {
    // Small files come from servers that do not give ranges.
    const res = await fetch(url, { signal })
    if (!res.ok) throw new Error(`${res.status} for ${url}`)
    const data = Buffer.from(await res.arrayBuffer())
    await writeFile(part, data)
    onBytes(data.length)
  } else {
    const done = new Set<number>(existsSync(part) && existsSync(list) ? JSON.parse(await readFile(list, 'utf8')) : [])
    const length = (i: number) => Math.min(size, (i + 1) * CHUNK) - i * CHUNK
    for (const i of done) onBytes(length(i))
    const file = await open(part, done.size ? 'r+' : 'w')
    const queue = Array.from({ length: Math.ceil(size / CHUNK) }, (_, i) => i).filter(i => !done.has(i))
    const worker = async () => {
      for (let i = queue.shift(); i !== undefined; i = queue.shift()) {
        const from = i * CHUNK
        for (let attempt = 1; ; attempt++) {
          signal?.throwIfAborted()
          try {
            const res = await fetch(url, { headers: { range: `bytes=${from}-${from + length(i) - 1}` }, signal: AbortSignal.any([AbortSignal.timeout(180_000), ...(signal ? [signal] : [])]) })
            const data = Buffer.from(await res.arrayBuffer())
            if (res.status !== 206 || data.length !== length(i)) throw new Error(`${res.status} for ${url}`)
            await file.write(data, 0, data.length, from)
            break
          } catch (error) {
            if (attempt === 10 || signal?.aborted) throw error
            await wait(Math.min(20_000, 1000 * 2 ** attempt))
          }
        }
        done.add(i)
        onBytes(length(i))
        await writeFile(list, JSON.stringify([...done]))
      }
    }
    try {
      const results = await Promise.allSettled(Array.from({ length: CONNECTIONS }, worker))
      for (const r of results) if (r.status === 'rejected') throw r.reason
    } finally {
      await file.close()
    }
  }
  if ((await sha256(part)) !== sum) {
    await Promise.all([part, list].map(f => rm(f, { force: true })))
    throw new Error(`Checksum mismatch for ${url}`)
  }
  await rename(part, target)
  await rm(list, { force: true })
}
