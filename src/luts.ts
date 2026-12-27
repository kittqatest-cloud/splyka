// Colour tables in use. A table is loaded once and stays.
import { readCube } from '../shared/cube.ts'
import type { MediaClip } from '../shared/types.ts'

type Table = ReturnType<typeof readCube>
const tables = new Map<string, Table | Promise<unknown>>()
export const lutTable = (id: string) => {
  const table = tables.get(id)
  return table && 'data' in table ? table : undefined
}

/** Loads the tables that the clips use. True when something new has come. */
export async function loadLuts(clips: MediaClip[]) {
  const ids = [...new Set(clips.flatMap(c => (c.lut ? [c.lut.id] : [])))].filter(id => !lutTable(id))
  await Promise.all(ids.map(id => {
    if (!tables.has(id)) tables.set(id, fetch(`/api/luts/${id}`).then(async res => {
      if (res.ok) tables.set(id, readCube(await res.text()))
    }).catch(() => void tables.delete(id)))
    return tables.get(id)
  }))
  return ids.some(id => !!lutTable(id))
}
