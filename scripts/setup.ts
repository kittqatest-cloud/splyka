// Downloads FFmpeg and all the models into tools/ at once. The editor also downloads each of them by itself when it is needed.
import { fetchModel, modelIds, modelState } from '../server/models.ts'

const show = setInterval(() => {
  const line = modelIds.map(modelState).filter(m => m.status === 'loading').map(m => `${m.id} ${Math.round(m.progress * 100)}%`).join(', ')
  if (line) console.log(line)
}, 15_000)
await Promise.all(modelIds.map(fetchModel))
clearInterval(show)
const missing = modelIds.map(modelState).filter(m => m.status !== 'ready')
if (missing.length) {
  console.error('Not downloaded:', missing.map(m => m.id).join(', '), '- run the setup again, it continues where it stopped')
  process.exitCode = 1
} else console.log('setup complete')
