import { autoEdit, hasStory, type AutoMusic, type AutoWish } from '../shared/auto.ts'
import { pathOfLook } from '../shared/frame.ts'
import { TUNES } from '../shared/music.ts'
import { frameSize, projectDuration, uid } from '../shared/timeline.ts'
import type { Look, Media, MediaClip, Project } from '../shared/types.ts'
import { api, askModel } from './api.ts'
import { locale, tr } from './lang.ts'
import { player } from './engine/player.ts'
import { CAPTION_PRESETS, TITLE_PRESETS } from './presets.ts'
import { loadPeaks, loadWords, loudnessOf, wordsOf } from './sound.ts'
import { edit, isEmptyPath, notify, prune, saveNow, useStore, writeDown } from './store.ts'

const looks = new Map<string, Look>()
/** Titles that suit the styles: big, handwritten, a billboard, a headline. */
const TITLES = { dynamic: TITLE_PRESETS[3], warm: TITLE_PRESETS[6], cinema: TITLE_PRESETS[2], story: TITLE_PRESETS[0] }

/** Our own tune for a style, the next one for every new version. */
function tuneOf(wish: AutoWish) {
  const own = TUNES.filter(t => t.style === wish.style)
  const next = own[wish.seed % own.length]
  // A project may remember a tune that the program no longer has.
  if (wish.music.startsWith('tune:')) return TUNES.find(t => t.id === wish.music.slice(5)) ?? next
  return wish.music === 'auto' ? next : undefined
}
async function musicOf(wish: AutoWish): Promise<AutoMusic | null> {
  const tune = tuneOf(wish)
  if (tune) {
    const { media } = await api.music(tune.id)
    let file = media
    // It is prepared like any other file: a second at most.
    while (file.status === 'processing') {
      await new Promise(r => setTimeout(r, 150))
      file = (await api.media()).find(m => m.id === media.id) ?? { ...file, status: 'error' }
    }
    if (file.status !== 'ready') return null
    const beat = 60 / tune.bpm
    return { mediaId: file.id, duration: file.duration, main: tune.main, beats: Array.from({ length: Math.floor((file.duration - (tune.first ?? 0)) / beat) }, (_, i) => (tune.first ?? 0) + i * beat) }
  }
  const own = useStore.getState().media.find(m => m.id === wish.music && m.kind === 'audio')
  if (!own) return null
  const { beats } = await api.beats(own.id)
  return { mediaId: own.id, duration: own.duration, beats, main: 0 }
}

/** Makes a video out of a wish: a new project, or with `again` another version of the open one. */
export async function autoMake(wish: AutoWish, again = false) {
  const stop = new AbortController()
  const show = (text: string, progress: number) => useStore.setState({ work: { text, progress, stop: () => stop.abort() } })
  try {
    if (again) await saveNow()
    show(tr('Смотрю видео и фото'), 0)
    const media = await api.media()
    useStore.setState({ media })
    const files = wish.files.flatMap(id => media.find(m => m.id === id && m.status === 'ready' && m.kind !== 'audio') ?? [])
    if (!files.length) throw new Error(tr('Выберите видео или фото.'))
    // People are found by the same model that removes the background. Without it the rest still works.
    if ((await api.models()).find(m => m.id === 'cutout')?.status !== 'ready') await askModel('cutout')
    const waiting = files.filter(f => !looks.has(f.id))
    let done = 0
    await Promise.all([0, 1].map(async () => {
      for (let f = waiting.shift(); f && !stop.signal.aborted; f = waiting.shift()) {
        looks.set(f.id, await api.look(f.id, stop.signal))
        done++
        show(tr('Смотрю видео и фото'), done / (done + waiting.length + 1))
      }
    }))
    const talking = files.filter(f => f.kind === 'video' && f.hasAudio)
    if (wish.style === 'story') {
      for (const [i, f] of talking.filter(f => !f.spoken).entries()) {
        const all = talking.filter(t => !t.spoken).length || 1
        const listen = () => writeDown(f.id, 'auto', p => show(tr('Слушаю, что говорят'), (i + p) / all), stop.signal)
        await listen().catch(async error => {
          if (error.need && (await askModel(error.need))) return listen()
          throw error
        })
        if (stop.signal.aborted) return
      }
      await loadWords(useStore.getState().media.filter(m => files.some(f => f.id === m.id)))
    }
    show(tr('Подбираю кадры'), 0)
    await Promise.all(talking.map(f => loadPeaks(f.id)))
    const music = await musicOf(wish)
    if (stop.signal.aborted) return
    const whole = (mediaId: string): MediaClip => ({ id: '', type: 'media', kind: 'video', mediaId, start: 0, duration: 1e5, offset: 0, speed: 1, volume: 1, fit: 'contain', flipX: false, fadeIn: 0, fadeOut: 0, transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 } })
    let tracks = autoEdit({
      wish, media, looks, music, wordsOf, title: TITLES[wish.style].style, captions: CAPTION_PRESETS[2].style,
      loudness: (id, from, to) => loudnessOf(whole(id), from, to),
    })
    if (!tracks.some(t => t.kind === 'video' && t.clips.length)) throw new Error(tr('Из этих файлов не получилось собрать ролик.'))

    // A frame of another shape follows the people. The numbers of their places come from the same look at the files.
    const size = frameSize(wish.aspect, 1080)
    const frame = size.width / size.height
    const shapeOf = (m: Media) => Math.max(m.width / m.height / frame, (frame * m.height) / m.width)
    const lost = tracks.flatMap(t => t.clips).filter((c): c is MediaClip => c.type === 'media' && c.kind !== 'audio' && shapeOf(media.find(m => m.id === c.mediaId)!) > 1.15)
    const main = tracks.findLast(t => t.kind === 'video')
    const quick = wish.style === 'dynamic'
    tracks = tracks.map(t => ({ ...t, clips: t.clips.map(c => {
      // The lively style frames its photos itself.
      if (c.type !== 'media' || !lost.includes(c) || (quick && c.kind === 'image')) return c
      const file = media.find(m => m.id === c.mediaId)!
      const look = looks.get(c.mediaId)!
      const held = look.held.filter(v => v > 0)
      // A group does not fit into a narrow frame: it is shown whole.
      if (!held.length || held.reduce((n, v) => n + v, 0) / held.length < (c.kind === 'image' ? 0.85 : 0.6)) return c.kind === 'video' && held.length && t === main && !quick ? { ...c, fit: 'contain' as const } : c
      const path = pathOfLook(look, `auto-${c.mediaId}`, file.width / file.height, frame)
      return isEmptyPath(path) ? c : { ...c, fit: 'cover' as const, centred: true, tracking: path }
    }) }))
    if (stop.signal.aborted) return
    // Only pictures shown whole leave empty sides to fill.
    const backdrop = !quick && tracks.some(t => t.kind === 'video' && t.clips.some(c => c.type === 'media' && c.fit === 'contain')) ? 'blur' as const : undefined
    const now = Date.now()
    const date = new Date(now).toLocaleDateString(locale, { day: 'numeric', month: 'long' })
    if (again) {
      edit(p => ({ ...p, tracks, backdrop, auto: wish }))
      prune()
      player.seek(0)
    } else {
      const project: Project = { id: uid(), name: wish.title.trim() || tr('Ролик {0}', date), aspect: wish.aspect, fps: 30, background: '#000000', backdrop, loud: true, tracks, createdAt: now, updatedAt: now, auto: wish }
      await api.saveProject(project)
      location.hash = `#/p/${project.id}`
    }
    if (wish.style === 'story' && !hasStory(wish.files, wordsOf)) notify(tr('Речи в этих видео почти нет, поэтому получился ролик в тёплом стиле.'))
    else if (projectDuration({ tracks }) < wish.seconds * 0.8) notify(tr('Материала хватило на более короткий ролик. Добавьте ещё видео или фото, если нужен длиннее.'))
  } catch (error) {
    if (!stop.signal.aborted) throw error
  } finally {
    useStore.setState({ work: null })
  }
}
