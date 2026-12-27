// Answers clicks on an object. The network takes seconds to load, so its process stays for a while after the last click.
import { spawn, type ChildProcess } from 'node:child_process'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import type { Media } from '../shared/types.ts'
import { mediaDir } from './media.ts'

let child: ChildProcess | null = null
let count = 0
const waiting = new Map<number, { resolve: (mask: string) => void; reject: (error: Error) => void }>()

function start() {
  const next = spawn(process.execPath, [join(import.meta.dirname, 'object-worker.ts')], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
  let errors = ''
  next.stderr!.on('data', d => (errors = (errors + d).slice(-2000)))
  createInterface({ input: next.stdout! }).on('line', line => {
    if (!line.startsWith('{')) return
    const { id, mask, error } = JSON.parse(line)
    const one = waiting.get(id)
    waiting.delete(id)
    if (mask) one?.resolve(mask)
    else one?.reject(new Error(error))
  })
  next.on('close', () => {
    if (child === next) child = null
    for (const one of waiting.values()) one.reject(new Error(errors || 'closed'))
    waiting.clear()
  })
  return next
}

/** The object under the clicks: 256 by 256 bytes in base64, where 128 is its border. */
export function lookAt(media: Media, at: number, clicks: object[]) {
  child ??= start()
  const id = ++count
  return new Promise<string>((resolve, reject) => {
    waiting.set(id, { resolve, reject })
    child!.stdin!.write(JSON.stringify({ id, file: join(mediaDir(media.id), media.file), at, still: media.kind === 'image', clicks }) + '\n')
  }).catch(error => {
    console.error('object search failed', error.message)
    throw Object.assign(new Error('Не удалось найти предмет. Подробности в журнале Splyka.'), { status: 500 })
  })
}
/** Frees the graphics card before a long job. */
export const stopLooking = () => child?.kill()
process.on('exit', stopLooking)
