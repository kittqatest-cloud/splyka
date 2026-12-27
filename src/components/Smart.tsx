// Settings that rely on analysis of the picture: steady camera, following an object, enlarging.
import { useSyncExternalStore } from 'react'
import { hostOf } from '../../shared/place.ts'
import { enlargedFps, smoothPlan } from '../../shared/smooth.ts'
import { clipEnd, sourceEnd } from '../../shared/timeline.ts'
import type { Clip, Cover, Media, MediaClip } from '../../shared/types.ts'
import { player } from '../engine/player.ts'
import { zoomOf } from '../engine/steady.ts'
import { attach, derive, enlarge, followSize, setClip, smooth, stopLarger, stopTracking, takeLarger, useStore } from '../store.ts'
import { Processing } from './Processing.tsx'
import { Check, Section, Segmented, Select, Slider } from './fields.tsx'
import { decimal as comma, tr } from '../lang.ts'


export function SteadySettings({ clip, media }: { clip: MediaClip; media: Media }) {
  const on = clip.steady !== undefined
  // The zoom is known only after the camera path has loaded.
  useSyncExternalStore(player.subscribe, player.getLoads)
  const zoom = on ? zoomOf(clip, clip.offset, sourceEnd(clip)) : null
  return (
    <Section title={tr('Стабилизация')} folded active={on}>
      <Check label={tr('Убрать дрожание камеры')} value={on} onChange={v => {
        setClip(clip.id, { steady: v ? 0.5 : undefined })
        if (v) void derive(media.id, 'motion')
      }} />
      {on && <Processing media={media} kind="motion" onStop={() => setClip(clip.id, { steady: undefined })} />}
      {on && media.derived?.motion?.status === 'ready' && (
        <>
          <Slider label={tr('Плавность')} unit="%" factor={100} min={0} max={100} value={clip.steady!} onChange={steady => setClip(clip.id, { steady })} />
          {zoom && zoom > 1.005 && <p className="hint">{tr('Кадр увеличен до')} {Math.round((zoom - 1) * 100)}{tr('%, чтобы края не были видны.')}</p>}
        </>
      )}
    </Section>
  )
}

const newCover = (kind: Cover['kind']): Cover => ({ kind, shape: 'ellipse', size: 1.25, strength: 0.6 })

export function TrackSettings({ clip }: { clip: MediaClip }) {
  const job = useStore(s => s.tracking)
  const picking = useStore(s => s.picking === clip.id)
  const track = clip.tracking
  const cover = clip.cover
  const setCover = (change: Partial<Cover>) => setClip(clip.id, { cover: { ...cover!, ...change } }, Object.keys(change).join())
  const pick = () => {
    player.pause()
    if (player.time < clip.start || player.time > clipEnd(clip) - 0.04) player.seek(clip.start)
    useStore.setState({ picking: clip.id })
  }
  if (job)
    return (
      <Section title={tr('Слежение за объектом')} folded active>
        {job.clipId !== clip.id ? <p className="hint">{tr('Сейчас идёт слежение в другом клипе.')}</p> : (
          <div className="job" role="status">
            <span>{job.progress > 0 ? tr('Слежу за объектом… {0}%', Math.round(job.progress * 100)) : tr('Готовлюсь…')}</span>
            <progress value={job.progress || undefined} />
            <button type="button" className="quiet" onClick={stopTracking}>{tr('Остановить')}</button>
          </div>
        )}
      </Section>
    )
  const end = track ? track.from + (track.boxes.length / 4 - 1) * track.step : 0
  const short = track && (clip.offset < track.from - 0.2 || sourceEnd(clip) > end + 0.2)
  return (
    <Section title={tr('Слежение за объектом')} folded active={!!clip.tracking}>
      {picking ? <p className="hint">{tr('Обведите объект рамкой прямо на кадре.')} <button type="button" className="quiet" onClick={() => useStore.setState({ picking: null })}>{tr('Отмена')}</button></p> : (
        <button type="button" className={track ? 'quiet' : 'wide'} onClick={pick}>{track ? tr('Выбрать объект заново') : tr('Выбрать объект на кадре')}</button>
      )}
      {!track && !picking && <p className="hint">{tr('Объект можно закрыть размытием, держать в центре кадра или привязать к нему текст и картинку.')}</p>}
      {track && (
        <>
          {track.lost > 0.3 && <p className="hint">{tr('Объект терялся из виду примерно на')} {comma(track.lost)} {tr('с. Проверьте рамку в этих местах.')}</p>}
          {short && <p className="hint">{tr('Клип стал длиннее, чем при слежении. Выберите объект заново.')}</p>}
          <Check label={tr('Держать объект в центре')} value={!!clip.centred} onChange={centred => setClip(clip.id, centred ? { centred, fit: 'cover' } : { centred })} />
          {clip.centred && <p className="hint">{tr('Кадр движется, пока есть запас картинки по краям. Увеличьте масштаб, если запаса мало.')}</p>}
          <Select<Cover['kind'] | 'none'> label={tr('Закрыть объект')} value={cover?.kind ?? 'none'} options={[['none', tr('Нет')], ['blur', tr('Размытие')], ['mosaic', tr('Мозаика')]]}
            onChange={kind => setClip(clip.id, { cover: kind === 'none' ? undefined : cover ? { ...cover, kind } : newCover(kind) })} />
          {cover && (
            <>
              <Segmented label={tr('Форма')} value={cover.shape} options={[['ellipse', tr('Овал')], ['rect', tr('Рамка')]]} onChange={shape => setCover({ shape })} />
              <Slider label={tr('Размер')} unit="%" factor={100} min={50} max={300} value={cover.size} onChange={size => setCover({ size })} />
              <Slider label={tr('Сила')} unit="%" factor={100} min={0} max={100} value={cover.strength} onChange={strength => setCover({ strength })} />
              <p className="hint">{tr('Просмотрите клип целиком: если слежение где-то сбилось, лицо будет видно.')}</p>
            </>
          )}
          <p className="hint">{tr('Чтобы текст или картинка двигались за объектом, выделите их и выберите «Привязать к» в разделе «Положение».')}</p>
          <button type="button" className="quiet" onClick={() => setClip(clip.id, { tracking: undefined, cover: undefined, centred: undefined })}>{tr('Убрать слежение')}</button>
        </>
      )}
    </Section>
  )
}

/** Ties a clip to an object tracked in another clip. Shown only when there is such an object. */
export function FollowSettings({ clip }: { clip: Clip }) {
  const project = useStore(s => s.project)!
  const media = useStore(s => s.media)
  const own = clip.type === 'media' ? clip.tracking?.id : undefined
  const objects = new Map<string, string>()
  for (const track of project.tracks) for (const c of track.clips)
    if (c.type === 'media' && c.tracking && c.tracking.id !== own && !objects.has(c.tracking.id)) objects.set(c.tracking.id, tr('Объект: {0}', media.find(m => m.id === c.mediaId)?.name ?? tr('клип')))
  if (!objects.size && !clip.follow) return null
  const missing = clip.follow && !hostOf(project, clip.follow.id, clip.start)
  return (
    <>
      <Select label={tr('Привязать к')} value={missing ? 'none' : clip.follow?.id ?? 'none'} options={[['none', tr('Нет')], ...objects]} onChange={id => attach(clip.id, id === 'none' ? null : id)} />
      {clip.follow && !missing && <Check label={tr('Менять размер вместе с объектом')} value={!!clip.follow.size} onChange={on => followSize(clip.id, on)} />}
    </>
  )
}

/** Seconds of work for one frame, measured on a laptop with built-in graphics. */
const costOf = (m: Media) => 0.6 + (2.8 * m.width * m.height) / 1e6
export const lasts = (seconds: number) => (seconds < 90 ? tr('около минуты') : seconds < 5400 ? tr('примерно {0} мин', Math.round(seconds / 60)) : tr('примерно {0} ч', comma(seconds / 3600)))

/** Progress of the copy that will take the place of the file. */
export function CopyJob({ clip, doing, ready }: { clip: MediaClip; doing: string; ready: string }) {
  const copy = useStore(s => s.media.find(m => m.id === clip.larger?.mediaId))
  return (
    <div className="job" role="status">
      {copy?.status === 'ready' ? <button type="button" className="quiet" onClick={takeLarger}>{ready}</button> : (
        <>
          <span>{copy?.progress ? `${doing}… ${Math.round(copy.progress * 100)}%` : tr('Готовлюсь…')}</span>
          <progress value={copy?.progress || undefined} />
          <button type="button" className="quiet" onClick={() => stopLarger(clip)}>{tr('Остановить')}</button>
        </>
      )}
    </div>
  )
}

/** Offers to draw the missing frames of a slowed clip. */
export function SmoothSettings({ clip, media }: { clip: MediaClip; media: Media }) {
  const fps = useStore(s => s.project!.fps)
  const working = clip.larger?.how === 'smooth'
  const plan = smoothPlan(clip, media, fps)
  if (!plan && !working) return null
  return (
    <Section title={tr('Плавное замедление')}>
      {working ? <CopyJob clip={clip} doing={tr('Рисую кадры')} ready={tr('Поставить плавную версию')} /> : clip.larger ? <p className="hint">{tr('Станет доступно, когда закончится другая обработка.')}</p> : (
        <>
          <button type="button" onClick={() => smooth(clip, plan!)}>{tr('Дорисовать кадры')}</button>
          <p className="hint">
            {tr('Файл снят с частотой')} {Math.round(media.fps)} {tr('к/с, на такой скорости движение идёт рывками. Нейросеть нарисует недостающие кадры, это займёт')} {lasts(6 + plan!.frames * (0.03 + (0.32 * media.width * media.height) / 1e6))}.
            {' '}{tr('Сначала выберите скорость: если потом замедлить сильнее, кадры придётся рисовать заново. Монтировать в это время можно.')}
          </p>
        </>
      )}
    </Section>
  )
}

export function EnlargeSettings({ clip, media }: { clip: MediaClip; media: Media }) {
  const fps = useStore(s => s.project!.fps)
  const longest = Math.max(media.width, media.height)
  const sides = ([[1920, 'Full HD'], [3840, '4K']] as const).filter(([side]) => side >= longest * 1.2)
  const frames = clip.kind === 'image' ? 1 : (sourceEnd(clip) - clip.offset + 0.6) * Math.min(enlargedFps(clip, fps), media.fps || 30)
  if (!sides.length && !clip.larger) return null
  return (
    <Section title={tr('Улучшить качество')} folded active={!!clip.larger}>
      {clip.larger?.how ? <p className="hint">{tr('Станет доступно, когда закончится другая обработка.')}</p> : clip.larger ? (
        <CopyJob clip={clip} doing={tr('Увеличиваю')} ready={tr('Поставить улучшенную версию')} />
      ) : (
        <>
          <div className="chips">
            {sides.map(([side, name]) => <button type="button" key={side} onClick={() => enlarge(clip, side)}>{tr('Увеличить до')} {name}</button>)}
          </div>
          <p className="hint">{tr('Сейчас')} {media.width}×{media.height}{tr('. Нейросеть дорисует детали, это займёт')} {lasts(8 + frames * costOf(media))}. {clip.kind === 'image' ? '' : tr('Обработается только видимая часть клипа. ')}{tr('Монтировать в это время можно.')}</p>
        </>
      )}
    </Section>
  )
}
