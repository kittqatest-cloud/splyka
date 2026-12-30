import { rememberLang, say } from './say.ts'
import { hasShortcut, makeShortcut } from './shortcut.ts'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createReadStream, existsSync } from 'node:fs'
import { readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import express, { type NextFunction, type Request, type Response } from 'express'
import { TUNES } from '../shared/music.ts'
import { MAX_FPS } from '../shared/smooth.ts'
import { projectDuration } from '../shared/timeline.ts'
import type { Derived, ImportResult, Media, MediaClip, Project, ProjectSummary } from '../shared/types.ts'
import { soundPiece } from './audio.ts'
import { cancelDerive, cutObject, derive, enlarge, LARGEST, smooth } from './derive.ts'
import { appendExport, cancelExport, finishExport, startExport } from './export.ts'
import { addLut, listLuts, lutFile, removeLut } from './luts.ts'
import { derivedFile, getMedia, smallPicture, importMedia, importPath, listMedia, loadLibrary, mediaDir, removeMedia } from './media.ts'
import { fetchModel, hasModel, isModel, modelIds, modelState, needModel, stopModel } from './models.ts'
import { beatsOf, lookOf, readWords } from './notes.ts'
import { lookAt, stopLooking } from './object.ts'
import { paths, root } from './paths.ts'
import { forgetPhones, guardPhone, isPhone, keepPhone, opensAtStart, phoneAccess, startPhone, stopPhone } from './phone.ts'
import { pickFiles } from './pick.ts'
import { finish, getRender, reportRender, startRender } from './render.ts'
import { listVoices, speak } from './speech.ts'
import { deleteUnused, emptyTrash, storageReport } from './storage.ts'
import { cancelTrack, getTrack, startFocus, startTrack } from './track.ts'
import { cancelJob, FAST, getJob, pathTooLong, startTranscribe } from './transcribe.ts'

const PORT = Number(process.env.PORT ?? 4790)
const app = express()
// Otherwise /API/Quit would be the same address as /api/quit and pass by the checks.
app.enable('case sensitive routing')
const ID = /^[a-z0-9-]{4,40}$/

// The editor is for this computer, and for a phone the user lets in (see phone.ts). The Host check stops other sites from reaching it through DNS,
// and the custom header makes browsers refuse cross-site writes.
const json = express.json({ limit: '50mb' })
app.use(rememberLang)
app.use((req, res, next) => {
  if (isPhone(req)) return guardPhone(req, res, next, json)
  const host = (req.headers.host ?? '').replace(/:\d+$/, '')
  if (!['localhost', '127.0.0.1'].includes(host)) return void res.status(403).end()
  if (req.method !== 'GET' && req.method !== 'HEAD' && req.headers['x-skleyka'] !== '1') return void res.status(403).end()
  next()
})

const id = (req: Request) => {
  const value = String(req.params.id)
  if (!ID.test(value)) throw Object.assign(new Error('Bad id'), { status: 400 })
  return value
}

app.get('/api/status', (_req, res) => {
  res.json({ ffmpeg: hasModel('ffmpeg'), home: process.env.SPLYKA_HOME })
})
/** The installed program puts its own actions here, see launch.ts. */
export const program = { quit: () => process.exit(0), window: () => {} }
app.post('/api/quit', (_req, res) => {
  res.on('finish', () => program.quit())
  res.json({ ok: true })
})
app.post('/api/window', (_req, res) => {
  program.window()
  res.json({ ok: true })
})

// Access from a phone
app.get('/api/phone', async (_req, res) => void res.json(await phoneAccess()))
app.post('/api/phone', async (_req, res) => {
  await startPhone(app)
  res.json(await phoneAccess())
})
app.put('/api/phone', json, async (req, res) => {
  keepPhone(req.body?.always === true)
  res.json(await phoneAccess())
})
app.delete('/api/phone', async (req, res) => {
  stopPhone()
  if (req.query.forget) forgetPhones()
  res.json(await phoneAccess())
})

// Parts that are downloaded when they are needed
const modelId = (req: Request) => {
  const value = String(req.params.model)
  if (!isModel(value)) throw Object.assign(new Error('Bad model'), { status: 400 })
  return value
}
app.get('/api/models', (_req, res) => void res.json(modelIds.map(modelState)))
app.post('/api/models/:model', (req, res) => {
  void fetchModel(modelId(req))
  res.json(modelState(modelId(req)))
})
app.delete('/api/models/:model', (req, res) => {
  stopModel(modelId(req))
  res.json({ ok: true })
})

// Media
app.get('/api/media', (_req, res) => void res.json(listMedia()))
app.post('/api/media', async (req, res) => {
  const name = basename(decodeURIComponent(String(req.headers['x-filename'] ?? 'file')))
  res.json(await importMedia(name, req))
})
app.post('/api/pick', async (_req, res) => {
  const results: ImportResult[] = []
  // A closed tab closes the dialog as well.
  const gone = new AbortController()
  res.on('close', () => gone.abort())
  for (const path of await pickFiles(gone.signal)) results.push(await importPath(path))
  res.json(results)
})
app.delete('/api/media/:id', async (req, res) => {
  cancelDerive(id(req))
  res.json({ ok: await removeMedia(id(req)) })
})

const derivedKind = (req: Request) => {
  const kind = String(req.params.kind)
  if (!['cutout', 'clean', 'studio', 'motion', 'vocals', 'music'].includes(kind)) throw Object.assign(new Error('Bad kind'), { status: 400 })
  return kind as Derived
}
app.post('/api/media/:id/derive/:kind', (req, res) => {
  const media = getMedia(id(req))
  const kind = derivedKind(req)
  if (media?.status !== 'ready') return void res.status(404).json({ error: 'Файл не найден.' })
  needModel(({ cutout: 'cutout', clean: 'voice', studio: 'voice', motion: 'ffmpeg', vocals: 'stems', music: 'stems' } as const)[kind])
  const fits = { cutout: media.kind !== 'audio', motion: media.kind === 'video', clean: media.hasAudio, studio: media.hasAudio, vocals: media.hasAudio, music: media.hasAudio }[kind]
  if (!fits) return void res.status(400).json({ error: 'Этому файлу такая обработка не подходит.' })
  derive(media, kind)
  res.json(media)
})
app.delete('/api/media/:id/derive/:kind', (req, res) => {
  cancelDerive(id(req), derivedKind(req))
  res.json({ ok: true })
})

app.post('/api/media/:id/enlarge', json, async (req, res) => {
  const media = getMedia(id(req))
  if (media?.status !== 'ready' || media.kind === 'audio') return void res.status(404).json({ error: 'Файл не найден.' })
  needModel('enlarge')
  const side = Number(req.body.side) === LARGEST ? LARGEST : LARGEST / 2
  if (Math.max(media.width, media.height) >= side) return void res.status(400).json({ error: 'Файл уже такого размера.' })
  const from = Math.max(0, Number(req.body.from) || 0)
  const to = Math.min(media.duration, Number(req.body.to) || media.duration)
  if (media.kind === 'video' && !(to - from > 0.05)) return void res.status(400).json({ error: 'Слишком короткий клип.' })
  // A slowed clip needs more frames than an ordinary one.
  const fps = Math.min(MAX_FPS, Math.max(60, Number(req.body.fps) || 0))
  res.json(await enlarge(media, from, to, side, fps))
})

// Smooth slow motion
app.post('/api/media/:id/smooth', json, async (req, res) => {
  const media = getMedia(id(req))
  if (media?.status !== 'ready' || media.kind !== 'video') return void res.status(404).json({ error: 'Файл не найден.' })
  needModel('smooth')
  const { from, to, fps, slow } = req.body
  const isRange = (r: unknown) => Array.isArray(r) && r.length === 2 && r.every(Number.isFinite)
  if (![from, to, fps].every(Number.isFinite) || from < 0 || to > media.duration + 0.05 || !(to - from > 0.05) || !(fps > media.fps && fps <= MAX_FPS) || !Array.isArray(slow) || slow.length > 400 || !slow.every(isRange)) {
    return void res.status(400).json({ error: 'Этому клипу дорисовка не подходит.' })
  }
  res.json(await smooth(media, { from, to, fps, slow }))
})

// Following an object
app.post('/api/track', json, (req, res) => {
  const { mediaId, from, to, at, box } = req.body
  const media = getMedia(String(mediaId))
  if (media?.status !== 'ready' || media.kind !== 'video') return void res.status(404).json({ error: 'Файл не найден.' })
  needModel('track')
  if (![from, to, at].every(Number.isFinite) || !Array.isArray(box) || box.length !== 4 || !box.every(Number.isFinite) || box[2] <= 0 || box[3] <= 0)
    return void res.status(400).json({ error: 'Обведите объект ещё раз.' })
  res.json(startTrack(media, from, to, at, box))
})
app.post('/api/focus', json, (req, res) => {
  const media = getMedia(String(req.body.mediaId))
  const [from, to, frame] = [req.body.from, req.body.to, req.body.frame]
  if (media?.status !== 'ready' || media.kind !== 'video') return void res.status(404).json({ error: 'Файл не найден.' })
  needModel('cutout')
  if (![from, to, frame].every(Number.isFinite) || !(to > from) || !(frame > 0.2 && frame < 5)) return void res.status(400).json({ error: 'Неверный отрезок.' })
  res.json(startFocus(media, from, to, frame))
})
app.get('/api/track/:id', (req, res) => {
  const job = getTrack(id(req))
  if (!job) return void res.status(404).json({ error: 'Задача не найдена.' })
  res.json(job)
})
app.delete('/api/track/:id', (req, res) => {
  cancelTrack(id(req))
  res.json({ ok: true })
})

// Cutting out an object by clicks
const isClick = (c: unknown) => !!c && typeof c === 'object' && 'x' in c && 'y' in c && 'add' in c && Number.isFinite(c.x) && Number.isFinite(c.y) && typeof c.add === 'boolean'
function objectOf(req: Request, res: Response): { media: Media; at: number; clicks: object[] } | null {
  const media = getMedia(String(req.body.mediaId))
  const { at, clicks } = req.body
  const refuse = (status: number, error: string) => {
    res.status(status).json({ error })
    return null
  }
  if (media?.status !== 'ready' || media.kind === 'audio') return refuse(404, 'Файл не найден.')
  needModel('object')
  if (!Number.isFinite(at) || !Array.isArray(clicks) || !clicks.length || clicks.length > 30 || !clicks.every(isClick)) return refuse(400, 'Щёлкните по предмету ещё раз.')
  return { media, at, clicks }
}
app.post('/api/object/look', json, async (req, res) => {
  const asked = objectOf(req, res)
  if (asked) res.json({ mask: await lookAt(asked.media, asked.at, asked.clicks) })
})
app.post('/api/object/cut', json, async (req, res) => {
  const asked = objectOf(req, res)
  if (!asked) return
  const from = Math.max(0, Number(req.body.from) || 0)
  const to = Math.min(asked.media.duration, Number(req.body.to) || asked.media.duration)
  if (asked.media.kind === 'video' && !(to - from > 0.05)) return void res.status(400).json({ error: 'Слишком короткий клип.' })
  stopLooking()
  res.json(await cutObject(asked.media, from, to, asked.at, asked.clicks))
})

// What is known about a file
const sounding = (req: Request, res: Response) => {
  const media = getMedia(id(req))
  if (media?.status === 'ready' && media.hasAudio) return media
  res.status(404).json({ error: 'В файле нет звука.' })
}
app.get('/api/media/:id/words', async (req, res) => {
  const media = sounding(req, res)
  if (media) res.json((await readWords(media)) ?? { language: '', words: [] })
})
/** Music that comes with the program becomes a file of the library when it is used. */
app.post('/api/music/:id', async (req, res) => {
  const tune = TUNES.find(t => t.id === req.params.id)
  if (!tune) return void res.status(404).json({ error: 'Файл не найден.' })
  res.json(await importMedia(`Splyka, ${say(tune.name, tune.id)}.m4a`, createReadStream(join(root, 'assets', 'music', `${tune.id}.m4a`))))
})
/** Five seconds of sound without any packing: the preview puts such pieces one after another without a gap. */
app.get('/api/media/:id/sound/:part/:n', async (req, res) => {
  const media = getMedia(id(req))
  const part = String(req.params.part)
  const n = Number(req.params.n)
  const file = media && (part === 'file' ? media.file : part in (media.derived ?? {}) ? derivedFile(media, part as Derived) : null)
  if (!media?.hasAudio || media.status !== 'ready' || !file || !Number.isInteger(n) || n < 0) return void res.status(404).end()
  const data = await soundPiece(join(mediaDir(media.id), file), n)
  res.set('cache-control', 'max-age=3600').type('application/octet-stream').send(data)
})
app.get('/api/media/:id/look', async (req, res) => {
  const media = getMedia(id(req))
  if (media?.status !== 'ready' || media.kind === 'audio') return void res.status(404).json({ error: 'Файл не найден.' })
  const gone = new AbortController()
  res.on('close', () => gone.abort())
  try {
    res.json(await lookOf(media, hasModel('cutout'), gone.signal))
  } catch (error) {
    if (!gone.signal.aborted) throw error
  }
})
app.get('/api/media/:id/beats', async (req, res) => {
  const media = sounding(req, res)
  if (media) res.json(await beatsOf(media))
})

// Colour tables
app.get('/api/luts', async (_req, res) => void res.json(await listLuts()))
app.post('/api/luts', express.text({ type: 'text/plain', limit: '80mb' }), async (req, res) => {
  res.json(await addLut(basename(decodeURIComponent(String(req.headers['x-filename'] ?? 'LUT'))), typeof req.body === 'string' ? req.body : ''))
})
app.get('/api/luts/:id', (req, res) => {
  if (!existsSync(lutFile(id(req)))) return void res.status(404).end()
  res.type('text/plain').sendFile(lutFile(id(req)), { maxAge: '1h' })
})
app.delete('/api/luts/:id', async (req, res) => {
  await removeLut(id(req))
  res.json({ ok: true })
})

// Speech
app.get('/api/voices', (_req, res) => void res.json(listVoices()))
app.post('/api/speak', json, async (req, res) => {
  const text = String(req.body.text ?? '').trim()
  if (!text) return void res.status(400).json({ error: 'Напишите текст для озвучки.' })
  if (text.length > 5000) return void res.status(400).json({ error: 'Слишком длинный текст: за один раз до 5000 знаков.' })
  needModel('speech')
  res.json(await speak(text, String(req.body.voice), Math.min(2, Math.max(0.5, Number(req.body.speed) || 1))))
})

// Disk space
app.get('/api/storage', async (_req, res) => void res.json(await storageReport()))
app.post('/api/storage/delete', json, async (req, res) => {
  const ids = (Array.isArray(req.body.ids) ? req.body.ids : []).filter((v: unknown) => typeof v === 'string' && ID.test(v))
  res.json({ freed: await deleteUnused(ids) })
})
app.post('/api/storage/trash', async (_req, res) => void res.json({ freed: await emptyTrash() }))
app.get('/media/:id/:part', async (req, res) => {
  const media = getMedia(id(req))
  const part = String(req.params.part)
  const file = media && (part in (media.derived ?? {}) ? derivedFile(media, part as Derived) : { file: media.file, thumbs: 'thumbs.jpg', screen: 'screen.jpg', peaks: 'peaks.bin' }[part])
  if (!media || !file) return void res.status(404).end()
  // A list of photos needs small ones: a phone cannot hold twenty pictures of 24 megapixels.
  if (part === 'screen' && media.kind !== 'image') return void res.status(404).end()
  if ((part === 'thumbs' || part === 'screen') && media.kind === 'image' && media.status === 'ready') await smallPicture(media, part)
  res.sendFile(join(mediaDir(media.id), file), { maxAge: '1h' })
})

// Projects
const projectFile = (pid: string) => join(paths.projects, `${pid}.json`)
const readProject = async (pid: string): Promise<Project> => JSON.parse(await readFile(projectFile(pid), 'utf8'))

app.get('/api/projects', async (_req, res) => {
  const files = (await readdir(paths.projects)).filter(f => f.endsWith('.json'))
  const list = await Promise.all(files.map(async (f): Promise<ProjectSummary> => {
    const p = await readProject(f.slice(0, -5))
    return { id: p.id, name: p.name, aspect: p.aspect, duration: projectDuration(p), updatedAt: p.updatedAt, cover: existsSync(coverFile(p.id)) }
  }))
  res.json(list.sort((a, b) => b.updatedAt - a.updatedAt))
})
app.get('/api/projects/:id', async (req, res) => {
  if (!existsSync(projectFile(id(req)))) return void res.status(404).end()
  res.json(await readProject(id(req)))
})
// The cover is the frame that was on the screen when the project was closed.
const coverFile = (pid: string) => join(paths.projects, `${pid}.jpg`)
app.get('/api/projects/:id/cover', (req, res) => {
  if (!existsSync(coverFile(id(req)))) return void res.status(404).end()
  res.sendFile(coverFile(id(req)), { headers: { 'cache-control': 'no-cache' } })
})
app.put('/api/projects/:id/cover', express.raw({ type: 'image/jpeg', limit: '1mb' }), async (req, res) => {
  if (!Buffer.isBuffer(req.body) || req.body.readUInt16BE(0) !== 0xffd8 || !existsSync(projectFile(id(req)))) return void res.status(400).end()
  await writeFile(coverFile(id(req)), req.body)
  res.json({ ok: true })
})
app.get('/api/projects/:id/version', async (req, res) => {
  if (!existsSync(projectFile(id(req)))) return void res.status(404).end()
  res.json({ updatedAt: (await readProject(id(req))).updatedAt })
})
app.put('/api/projects/:id', json, async (req, res) => {
  const target = projectFile(id(req))
  // `base` is the version the changes were made to. When it is not the last one, the other device was first.
  const base = Number(req.query.base)
  if (base && existsSync(target) && (await readProject(id(req))).updatedAt !== base) return void res.status(409).json({ error: 'Проект изменён на другом устройстве.' })
  // Written next to the target and renamed, so a crash cannot leave half a project.
  const part = `${target}.${randomUUID()}.part`
  await writeFile(part, JSON.stringify(req.body))
  await rename(part, target)
  res.json({ ok: true })
})
app.delete('/api/projects/:id', async (req, res) => {
  await rename(projectFile(id(req)), join(paths.trash, `project-${id(req)}-${Date.now()}.json`))
  await rm(coverFile(id(req)), { force: true })
  res.json({ ok: true })
})

// Speech recognition
app.post('/api/transcribe', json, (req, res) => {
  if (pathTooLong()) return void res.status(409).json({ error: 'Папка Splyka вложена слишком глубоко. Перенесите её ближе к корню диска, например в C:\\Splyka.' })
  const clips = (req.body.clips as MediaClip[]).filter(c => getMedia(c.mediaId)?.hasAudio)
  if (!clips.length) return void res.status(400).json({ error: 'В выбранных клипах нет звука.' })
  const language = /^([a-z]{2}|auto)$/.test(req.body.language) ? req.body.language : 'auto'
  needModel(language === 'auto' || FAST.includes(language) ? 'captions' : 'languages')
  const keep = getMedia(String(req.body.keep ?? ''))?.id
  res.json(startTranscribe(clips, language, keep))
})
app.get('/api/transcribe/:id', (req, res) => {
  const job = getJob(id(req))
  if (job) res.json(job)
  else res.status(404).end()
})
app.delete('/api/transcribe/:id', (req, res) => {
  cancelJob(id(req))
  res.json({ ok: true })
})

// Export
app.post('/api/export', (_req, res) => void res.json({ id: startExport() }))
app.post('/api/export/:id/chunk', async (req, res) => {
  await appendExport(id(req), req)
  res.json({ ok: true })
})
app.post('/api/export/:id/finish', json, async (req, res) => void res.json(await finishExport(id(req), req.body.project, req.body.codec)))
app.delete('/api/export/:id', async (req, res) => {
  await cancelExport(id(req))
  res.json({ ok: true })
})
// Export on this computer for a phone. The page that does the work reports here as well.
app.post('/api/render', json, (req, res) => {
  const project = String(req.body.projectId)
  if (!ID.test(project) || !existsSync(projectFile(project))) return void res.status(404).json({ error: 'Проект не найден.' })
  const { shortSide, fps, quality, codec } = req.body.options ?? {}
  if (![720, 1080, 1440, 2160].includes(shortSide) || ![24, 25, 30, 50, 60].includes(fps) || !['small', 'good', 'best'].includes(quality) || !['avc', 'hevc'].includes(codec)) return void res.status(400).json({ error: 'Неверные настройки экспорта.' })
  res.json(startRender(project, { shortSide, fps, quality, codec }, PORT))
})
app.get('/api/render/:id', (req, res) => {
  const entry = getRender(id(req))
  if (entry) res.json({ ...entry.job, projectId: entry.projectId, options: entry.options })
  else res.status(404).end()
})
app.post('/api/render/:id', json, (req, res) => {
  const { progress, stage, result, error } = req.body
  if (result || error) finish(id(req), { result, error })
  res.json({ go: reportRender(id(req), Number(progress) || 0, String(stage ?? '')) })
})
app.delete('/api/render/:id', (req, res) => {
  finish(id(req), { error: 'Остановлено' })
  res.json({ ok: true })
})
app.use('/exports', express.static(paths.exports))
app.post('/api/reveal', json, (req, res) => {
  const file = join(paths.exports, basename(String(req.body.file)))
  if (!existsSync(file)) return void res.status(404).end()
  spawn('explorer.exe', [`/select,${file}`], { detached: true, stdio: 'ignore' }).unref()
  res.json({ ok: true })
})

app.get('/api/shortcut', async (_req, res) => void res.json({ made: await hasShortcut() }))
app.post('/api/shortcut', async (_req, res) => {
  await makeShortcut()
  res.json({ made: true })
})

app.use(express.static(paths.dist))
app.use((error: Error & { status?: number; need?: string }, _req: Request, res: Response, _next: NextFunction) => {
  if (!error.status) console.error(error)
  if (!res.headersSent) res.status(error.status ?? 500).json({ error: error.status ? error.message : 'Ошибка сервера. Подробности в журнале Splyka.', need: error.need })
})

loadLibrary()
app.listen(PORT, '127.0.0.1', () => console.log(`Splyka: http://localhost:${PORT}`))
// The user asked for it, and only phones that were let in before get through without a new code.
if (opensAtStart()) startPhone(app).catch(error => console.error(error))
