// Colour tables (.cube) that the user has added. They are common to all projects.
import { createHash } from 'node:crypto'
import { readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { readCube } from '../shared/cube.ts'
import { paths } from './paths.ts'

const file = (id: string) => join(paths.luts, id)
const bad = (text: string) => Object.assign(new Error(text), { status: 400 })

export async function listLuts() {
  const names = (await readdir(paths.luts)).filter(f => f.endsWith('.name'))
  const list = await Promise.all(names.map(async f => ({ id: f.slice(0, -5), name: await readFile(file(f), 'utf8') })))
  return list.sort((a, b) => a.name.localeCompare(b.name))
}

export async function addLut(name: string, text: string) {
  try {
    readCube(text)
  } catch {
    throw bad('Это не цветовая таблица. Нужен файл .cube с таблицей 3D.')
  }
  const id = createHash('sha256').update(text).digest('hex').slice(0, 12)
  await writeFile(file(`${id}.cube`), text)
  await writeFile(file(`${id}.name`), name.replace(/\.cube$/i, '').slice(0, 60))
  return { id, name: name.replace(/\.cube$/i, '').slice(0, 60) }
}
export const lutFile = (id: string) => file(`${id}.cube`)
export const removeLut = (id: string) => Promise.all(['cube', 'name'].map(e => rm(file(`${id}.${e}`), { force: true })))
