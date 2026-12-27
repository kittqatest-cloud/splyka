import { randomUUID } from 'node:crypto'
import { createWriteStream, existsSync } from 'node:fs'
import { copyFile, rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { projectDuration } from '../shared/timeline.ts'
import type { Project } from '../shared/types.ts'
import { audibleClips, renderAudio } from './audio.ts'
import { ffmpeg } from './ffmpeg.ts'
import { paths } from './paths.ts'

const active = new Set<string>()
const video = (id: string) => join(paths.temp, `${id}.video.mp4`)

export function startExport() {
  const id = randomUUID()
  active.add(id)
  return id
}

/** Appends the next piece of the encoded video. The editor sends the pieces one after another. */
export async function appendExport(id: string, body: Readable) {
  if (!active.has(id)) throw new Error('Unknown export')
  await pipeline(body, createWriteStream(video(id), { flags: 'a' }))
}

export async function cancelExport(id: string) {
  if (active.delete(id)) await rm(video(id), { force: true })
}

function freeName(name: string) {
  const base = name.replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ').replace(/[. ]+$/, '').trim().slice(0, 80) || 'video'
  for (let i = 1; ; i++) {
    const file = i === 1 ? `${base}.mp4` : `${base} (${i}).mp4`
    if (!existsSync(join(paths.exports, file))) return file
  }
}

/** The folder for finished videos may be on another drive, where a file cannot be simply renamed. */
async function moveTo(from: string, to: string) {
  await rename(from, to).catch(async error => {
    if (error.code !== 'EXDEV') throw error
    await copyFile(from, to)
    await rm(from)
  })
}

/** Mixes the sound and joins it with the video that the editor encoded. */
export async function finishExport(id: string, project: Project, codec: 'avc' | 'hevc') {
  if (!active.has(id)) throw new Error('Unknown export')
  const audio = join(paths.temp, `${id}.m4a`)
  const output = join(paths.temp, `${id}.mp4`)
  try {
    await renderAudio(audibleClips(project), projectDuration(project), audio, ['-c:a', 'aac', '-b:a', '256k'])
    await ffmpeg(['-i', video(id), '-i', audio, '-map', '0:v', '-map', '1:a', '-c', 'copy', ...(codec === 'hevc' ? ['-tag:v', 'hvc1'] : []), '-movflags', '+faststart', output])
    const file = freeName(project.name)
    await moveTo(output, join(paths.exports, file))
    return { file, folder: paths.exports, size: (await stat(join(paths.exports, file))).size }
  } finally {
    active.delete(id)
    await Promise.all([video(id), audio, output].map(f => rm(f, { force: true })))
  }
}
