import { spawn } from 'node:child_process'
import { paths } from './paths.ts'

/** Runs FFmpeg. onTime receives the output position in seconds; onData receives raw stdout. */
export function ffmpeg(args: string[], opts: { onTime?: (t: number) => void; onData?: (b: Buffer) => void; cwd?: string } = {}) {
  return new Promise<void>((resolve, reject) => {
    const full = ['-hide_banner', '-nostdin', '-y', '-loglevel', 'error', ...(opts.onTime ? ['-progress', 'pipe:1'] : []), ...args]
    const child = spawn(paths.ffmpeg, full, { cwd: opts.cwd, windowsHide: true })
    let errors = ''
    child.stdout.on('data', (chunk: Buffer) => {
      if (opts.onData) opts.onData(chunk)
      else if (opts.onTime) {
        const m = /out_time_us=(\d+)/.exec(chunk.toString())
        if (m) opts.onTime(Number(m[1]) / 1e6)
      }
    })
    child.stderr.on('data', d => (errors = (errors + d).slice(-4000)))
    child.on('error', reject)
    child.on('close', code => (code === 0 ? resolve() : reject(new Error(errors.trim() || `FFmpeg exit code ${code}`))))
  })
}

export interface ProbeStream {
  codec_type: string
  codec_name: string
  pix_fmt?: string
  width?: number
  height?: number
  avg_frame_rate?: string
  duration?: string
  sample_aspect_ratio?: string
  color_transfer?: string
  disposition?: { attached_pic?: number }
  side_data_list?: { rotation?: number }[]
}

export function ffprobe(file: string) {
  return new Promise<{ streams: ProbeStream[]; format: { duration?: string; format_name: string } }>((resolve, reject) => {
    const child = spawn(paths.ffprobe, ['-v', 'error', '-of', 'json', '-show_streams', '-show_format', file], { windowsHide: true })
    let out = ''
    let err = ''
    child.stdout.on('data', d => (out += d))
    child.stderr.on('data', d => (err += d))
    child.on('error', reject)
    child.on('close', code => (code === 0 ? resolve(JSON.parse(out)) : reject(new Error(err.trim() || 'Cannot read the file'))))
  })
}
