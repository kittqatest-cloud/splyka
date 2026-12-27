import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

export const root = join(import.meta.dirname, '..')
const data = process.env.SKLEYKA_DATA ?? join(root, 'data')
// The installed program keeps its downloads apart from its own files.
const tools = process.env.SPLYKA_TOOLS ?? join(root, 'tools')

export const paths = {
  data,
  dist: join(root, 'dist'),
  tools,
  matting: join(tools, 'matting.onnx'),
  denoise: join(tools, 'denoise.onnx'),
  tracking: join(tools, 'track.onnx'),
  upscale: join(tools, 'upscale.onnx'),
  between: join(tools, 'between.onnx'),
  supertonic: join(tools, 'supertonic'),
  ffmpeg: join(tools, 'ffmpeg', 'ffmpeg.exe'),
  ffprobe: join(tools, 'ffmpeg', 'ffprobe.exe'),
  media: join(data, 'media'),
  projects: join(data, 'projects'),
  exports: process.env.SPLYKA_EXPORTS ?? join(data, 'exports'),
  luts: join(data, 'luts'),
  temp: join(data, 'temp'),
  trash: join(data, 'trash'),
}

for (const dir of [paths.media, paths.projects, paths.exports, paths.luts, paths.temp, paths.trash]) mkdirSync(dir, { recursive: true })
