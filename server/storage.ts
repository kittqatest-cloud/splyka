// What the editor keeps on the disk, and how to get the space back. Only files in the data folder are touched.
import { readdir, readFile, rm, stat, statfs } from 'node:fs/promises'
import { join } from 'node:path'
import type { Project, StorageReport } from '../shared/types.ts'
import { cancelDerive } from './derive.ts'
import { dropMedia, listMedia, mediaDir } from './media.ts'
import { paths } from './paths.ts'

/** Bytes that deleting a folder would free. A file with a second link elsewhere frees nothing. */
async function weight(path: string): Promise<number> {
  const info = await stat(path).catch(() => null)
  if (!info) return 0
  if (!info.isDirectory()) return info.nlink > 1 ? 0 : info.size
  const sizes = await Promise.all((await readdir(path)).map(name => weight(join(path, name))))
  return sizes.reduce((a, b) => a + b, 0)
}

async function usage() {
  const used = new Map<string, string[]>()
  for (const file of (await readdir(paths.projects)).filter(f => f.endsWith('.json'))) {
    const project: Project = JSON.parse(await readFile(join(paths.projects, file), 'utf8'))
    const ids = new Set(project.tracks.flatMap(t => t.clips.flatMap(c => (c.type === 'media' ? [c.mediaId, ...(c.larger ? [c.larger.mediaId] : [])] : []))))
    for (const id of ids) used.set(id, [...(used.get(id) ?? []), project.name])
  }
  return used
}

export async function storageReport(): Promise<StorageReport> {
  const used = await usage()
  const disk = await statfs(paths.media)
  const items = await Promise.all(listMedia().map(async m => {
    const source = await stat(join(mediaDir(m.id), m.file)).catch(() => null)
    return { id: m.id, name: m.name, kind: m.kind, size: await weight(mediaDir(m.id)), linked: (source?.nlink ?? 1) > 1, projects: used.get(m.id) ?? [] }
  }))
  return { free: disk.bavail * disk.bsize, items: items.sort((a, b) => b.size - a.size), trash: await weight(paths.trash), exports: await weight(paths.exports), folder: paths.exports }
}

/** Deletes library files for good. A file that any project uses is kept, whatever the request says. */
export async function deleteUnused(ids: string[]) {
  const used = await usage()
  let freed = 0
  for (const id of ids) {
    if (used.has(id) || !dropMedia(id)) continue
    cancelDerive(id)
    freed += await weight(mediaDir(id))
    await rm(mediaDir(id), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
  return freed
}

export async function emptyTrash() {
  const freed = await weight(paths.trash)
  for (const name of await readdir(paths.trash)) await rm(join(paths.trash, name), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  return freed
}
