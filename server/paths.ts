import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

export const root = join(import.meta.dirname, '..')
const data = process.env.SKLEYKA_DATA ?? join(root, 'data')

export const paths = {
  dist: join(root, 'dist'),
  tools: join(root, 'tools'),
  matting: join(root, 'tools', 'matting.onnx'),
  denoise: join(root, 'tools', 'denoise.onnx'),
  tracking: join(root, 'tools', 'track.onnx'),
  upscale: join(root, 'tools', 'upscale.onnx'),
  between: join(root, 'tools', 'between.onnx'),
  supertonic: join(root, 'tools', 'supertonic'),
  ffmpeg: join(root, 'tools', 'ffmpeg', 'ffmpeg.exe'),
  ffprobe: join(root, 'tools', 'ffmpeg', 'ffprobe.exe'),
  media: join(data, 'media'),
  projects: join(data, 'projects'),
  exports: join(data, 'exports'),
  temp: join(data, 'temp'),
  trash: join(data, 'trash'),
}

for (const dir of [paths.media, paths.projects, paths.exports, paths.temp, paths.trash]) mkdirSync(dir, { recursive: true })
