import { findClip, previousClip, sourceEnd, transitionInto, projectDuration } from '../../shared/timeline.ts'
import type { Animated, Direction, Mask, MaskShape, MediaClip, Project, SoundVersion, TextClip, Track, Transition } from '../../shared/types.ts'
import { clock } from '../../shared/clock.ts'
import { canFit } from '../../shared/fit.ts'
import { player } from '../engine/player.ts'
import { FONTS } from '../fonts.ts'
import { MASK_NAMES, newMask, TRANSITIONS } from '../presets.ts'
import {
  clearMarkers, derive, edit, fitInto, putBehind, reframe, report, resetTransform, setAllTransitions, setClip, setPace, setProject, setStyle, setText, setTransform, setVolume, updateClip, useStore, type ClipTab,
} from '../store.ts'
import { CropSettings, DetachButton, EffectSettings, KeySettings, LutSettings, MusicSettings, ObjectSettings } from './Extras.tsx'
import { ColorSettings } from './Looks.tsx'
import { AnimatedSlider, KeyBar, SpeedCurve } from './Motion.tsx'
import { Processing } from './Processing.tsx'
import { EnlargeSettings, FollowSettings, SmoothSettings, SteadySettings, TrackSettings } from './Smart.tsx'
import { setGuide, useGuideOn } from './Guide.tsx'
import { prepareSpeech } from './VoicePanel.tsx'
import { Icon } from './Icon.tsx'
import { SheetClose } from './SidePanel.tsx'
import { Check, Color, Section, Segmented, Select, Slider } from './fields.tsx'
import { decimal, tr } from '../lang.ts'

export function Inspector() {
  const project = useStore(s => s.project)!
  const selection = useStore(s => s.selection)
  const found = selection.length === 1 ? findClip(project, selection[0]) : undefined
  const sheet = useStore(s => s.sheet)
  return (
    <aside className="inspector" aria-label={tr('Настройки')} data-sheet={sheet === 'settings' || undefined}>
      <SheetClose />
      {selection.length > 1 ? <p className="hint">{tr('Выделено клипов:')} {selection.length}{tr('. Их можно двигать, дублировать и удалять вместе.')}</p>
        : !found ? <ProjectSettings />
          : found.clip.type === 'text' ? <TextSettings key={found.clip.id} clip={found.clip} track={found.track} />
            : <MediaSettings key={found.clip.id} clip={found.clip} track={found.track} />}
    </aside>
  )
}

function ProjectSettings() {
  const guided = useGuideOn()
  const project = useStore(s => s.project)!
  const lengths = [15, 30, 60, 90].filter(s => canFit(project, s))
  const shapes = ([['9:16', tr('вертикальная')], ['1:1', tr('квадрат')], ['4:5', tr('для ленты')], ['16:9', tr('горизонтальная')]] as [Project['aspect'], string][]).filter(([aspect]) => aspect !== project.aspect)
  const filled = project.tracks.some(t => t.kind === 'video' && t.clips.length)
  return (
    <>
    {lengths.length > 0 && (
      <Section title={tr('Длина ролика')}>
        <p className="hint">{tr('Сейчас {0}. Уложить в:', clock(Math.round(projectDuration(project))))}</p>
        <div className="chips">{lengths.map(s => <button type="button" key={s} onClick={() => fitInto(s).catch(report)}>{tr('{0} с', s)}</button>)}</div>
        <p className="hint">{tr('Короткие клипы останутся целыми, длинные подрежутся поровну. Титры и музыка сдвинутся вместе с ними.')}</p>
      </Section>
    )}
    <Section title={tr('Ролик')}>
      <Select label={tr('Формат')} value={project.aspect} onChange={aspect => setProject({ aspect })} options={[['9:16', '9:16'], ['16:9', '16:9'], ['1:1', '1:1'], ['4:5', '4:5']]} />
      <Select label={tr('Кадров в секунду')} value={project.fps} onChange={fps => setProject({ fps })} options={[[24, '24'], [25, '25'], [30, '30'], [50, '50'], [60, '60']]} />
      <Segmented label={tr('Поля вокруг видео')} value={project.backdrop ?? 'none'} onChange={v => setProject({ backdrop: v === 'none' ? undefined : v })} options={[['none', tr('Цвет')], ['blur', tr('Размытие')]]} />
      {project.backdrop !== 'blur' && <Color label={tr('Цвет полей')} value={project.background} onChange={background => setProject({ background })} />}
      {!!project.markers?.length && <button type="button" className="quiet" onClick={clearMarkers}>{tr('Убрать все метки (')}{project.markers.length})</button>}
      <Check label={tr('Подсказывать следующий шаг')} value={guided} onChange={setGuide} />
      <p className="hint">{tr('Выделите клип, чтобы изменить его размер, скорость, звук или стиль.')}</p>
    </Section>
    {filled && (
      <Section title={tr('Версия другого формата')}>
        <div className="chips">
          {shapes.map(([aspect, name]) => <button type="button" key={aspect} onClick={() => reframe(aspect, name)}>{aspect}</button>)}
        </div>
        <p className="hint">{tr('Получится копия проекта, где человек остаётся в кадре. Этот проект не изменится.')}</p>
      </Section>
    )}
    </>
  )
}

const PLACE: Animated[] = ['x', 'y', 'scale', 'rotation', 'opacity']

function Placement({ clip, plain }: { clip: MediaClip | TextClip; plain?: boolean }) {
  const common = { clip, plain }
  return (
    <>
      {!plain && <KeyBar clip={clip} props={PLACE} hint={tr('Поставьте ключ ромбом, сдвиньте курсор и измените значение: клип сам перейдёт от одного к другому.')} />}
      <AnimatedSlider {...common} prop="scale" label={tr('Масштаб')} unit="%" factor={100} min={5} max={400} onChange={scale => setTransform(clip.id, { scale }, 'scale')} />
      <AnimatedSlider {...common} prop="x" label={tr('По горизонтали')} unit="%" factor={100} min={-100} max={100} onChange={x => setTransform(clip.id, { x }, 'x')} />
      <AnimatedSlider {...common} prop="y" label={tr('По вертикали')} unit="%" factor={100} min={-100} max={100} onChange={y => setTransform(clip.id, { y }, 'y')} />
      <AnimatedSlider {...common} prop="rotation" label={tr('Поворот')} unit="°" min={-180} max={180} onChange={rotation => setTransform(clip.id, { rotation }, 'rotation')} />
      <AnimatedSlider {...common} prop="opacity" label={tr('Видимость')} unit="%" factor={100} min={0} max={100} onChange={opacity => setTransform(clip.id, { opacity }, 'opacity')} />
      {!plain && <FollowSettings clip={clip} />}
      <button type="button" className="quiet" onClick={() => resetTransform(clip.id)}>{tr('Сбросить положение')}{!plain && clip.keys ? tr(' и ключи') : ''}</button>
    </>
  )
}

function MaskSettings({ clip }: { clip: MediaClip }) {
  const mask = clip.mask
  const set = (change: Partial<Mask>) => setClip(clip.id, { mask: { ...mask!, ...change } }, Object.keys(change).join())
  const sized = mask && mask.shape !== 'line'
  return (
    <Section title={tr('Маска')} folded active={!!clip.mask}>
      <Select label={tr('Форма')} value={mask?.shape ?? 'none'} onChange={shape => setClip(clip.id, { mask: shape === 'none' ? undefined : mask ? { ...mask, shape } : newMask(shape) })}
        options={[['none', tr('Нет')], ...Object.entries(MASK_NAMES)] as [MaskShape | 'none', string][]} />
      {mask && (
        <>
          {sized && mask.shape !== 'band' && <Slider label={tr('Ширина')} unit="%" factor={100} min={2} max={200} value={mask.width} onChange={width => set({ width })} />}
          {sized && <Slider label={tr('Высота')} unit="%" factor={100} min={2} max={200} value={mask.height} onChange={height => set({ height })} />}
          <Slider label={tr('По горизонтали')} unit="%" factor={100} min={-100} max={100} value={mask.x} onChange={x => set({ x })} />
          <Slider label={tr('По вертикали')} unit="%" factor={100} min={-100} max={100} value={mask.y} onChange={y => set({ y })} />
          <Slider label={tr('Поворот')} unit="°" min={-180} max={180} value={mask.rotation} onChange={rotation => set({ rotation })} />
          <Slider label={tr('Мягкий край')} unit="%" factor={100} min={0} max={100} value={mask.feather} onChange={feather => set({ feather })} />
          {mask.shape === 'rect' && <Slider label={tr('Скругление')} unit="%" factor={100} min={0} max={100} value={mask.round} onChange={round => set({ round })} />}
          <Check label={tr('Скрыть то, что внутри')} value={mask.invert} onChange={invert => set({ invert })} />
        </>
      )}
    </Section>
  )
}

function SpeedSettings({ clip }: { clip: MediaClip }) {
  const curved = !!clip.curve
  return (
    <Section title={tr('Скорость')}>
      <Segmented label={tr('Режим')} value={curved ? 'curve' : 'even'} options={[['even', tr('Ровная')], ['curve', tr('Кривая')]]} onChange={v => {
        if (v === 'even') setPace(clip.id, clip.speed)
        else if (!curved) setPace(clip.id, [clip.offset, (clip.offset + sourceEnd(clip)) / 2, sourceEnd(clip)].map(s => ({ s, v: clip.speed })))
      }} />
      {curved ? <SpeedCurve clip={clip} /> : (
        <>
          <Slider label={tr('Скорость')} unit="x" min={0.1} max={8} step={0.05} value={clip.speed} onChange={speed => setPace(clip.id, speed)} />
          <div className="chips">
            {[0.5, 1, 1.5, 2, 4].map(s => <button type="button" key={s} aria-pressed={clip.speed === s} onClick={() => setPace(clip.id, s)}>{s}x</button>)}
          </div>
        </>
      )}
      <p className="hint">{tr('Клип длится')} {decimal(clip.duration)} {tr('с. Высота голоса не меняется.')}</p>
    </Section>
  )
}

function JoinSettings({ clip, track }: { clip: MediaClip; track: Track }) {
  const sound = clip.kind === 'audio'
  const touching = previousClip(track, clip)
  const active = transitionInto(track, clip)
  const current: Transition = clip.transition ?? { type: 'dissolve', duration: 0.8, direction: 'left' }
  const set = (change: Partial<Transition>) => {
    setClip(clip.id, { transition: { ...current, ...change } }, Object.keys(change).join())
    // The playhead goes to the joint, otherwise the change is not visible.
    if (!player.playing && Math.abs(player.time - clip.start) > current.duration / 2) player.seek(clip.start)
  }
  return (
    <Section title={tr('Переход от предыдущего клипа')}>
      {!touching ? <p className="hint">{tr('Перед этим клипом на дорожке ничего нет или остался промежуток. Придвиньте клипы вплотную.')}</p> : (
        <>
          <div className="chips joins">
            <button type="button" aria-pressed={!clip.transition} onClick={() => setClip(clip.id, { transition: undefined })}>{tr('Нет')}</button>
            {(sound ? [['dissolve', tr('Плавный стык')] as const] : TRANSITIONS).map(([type, name]) => <button type="button" key={type} aria-pressed={clip.transition?.type === type} onClick={() => set({ type })}>{name}</button>)}
          </div>
          {clip.transition && active && (
            <>
              <Slider label={tr('Длина')} unit={tr('с')} min={0.1} max={3} step={0.1} value={current.duration} onChange={duration => set({ duration })} />
              {active.half * 2 < current.duration - 0.01 && <p className="hint">{tr('Сейчас')} {decimal(active.half * 2)} {tr('с: переход не может быть длиннее самого короткого из двух клипов.')}</p>}
              {(current.type === 'slide' || current.type === 'wipe') && !sound && <Select<Direction> label={tr('Куда')} value={current.direction} onChange={direction => set({ direction })} options={[['left', tr('Влево')], ['right', tr('Вправо')], ['up', tr('Вверх')], ['down', tr('Вниз')]]} />}
              <button type="button" className="quiet" onClick={() => {
                player.seek(clip.start - active.half - 0.5)
                player.play()
              }}>{tr('Посмотреть')}</button>
              <button type="button" className="quiet" onClick={() => setAllTransitions(track.id, clip.transition!)}>{tr('Поставить на все стыки дорожки')}</button>
            </>
          )}
        </>
      )}
    </Section>
  )
}

function Fades({ clip }: { clip: MediaClip | TextClip }) {
  const max = Math.min(5, Math.floor(clip.duration * 5) / 10)
  const change = (key: 'fadeIn' | 'fadeOut', v: number) => edit(p => updateClip(p, clip.id, c => ({ ...c, [key]: v })), `${key}:${clip.id}`)
  return (
    <>
      <Slider label={tr('Плавное начало')} unit={tr('с')} min={0} max={max} step={0.1} value={Math.min(max, clip.fadeIn)} onChange={v => change('fadeIn', v)} />
      <Slider label={tr('Плавный конец')} unit={tr('с')} min={0} max={max} step={0.1} value={Math.min(max, clip.fadeOut)} onChange={v => change('fadeOut', v)} />
    </>
  )
}

function MediaSettings({ clip, track }: { clip: MediaClip; track: Track }) {
  const media = useStore(s => s.media.find(m => m.id === clip.mediaId))
  const wanted = useStore(s => s.tab)
  const tabs = ([['frame', tr('Кадр'), clip.kind !== 'audio'], ['color', tr('Цвет'), clip.kind !== 'audio'], ['speed', tr('Скорость'), clip.kind !== 'image'], ['sound', tr('Звук'), clip.kind !== 'image' && !!media?.hasAudio], ['join', tr('Стык'), true]] as [ClipTab, string, boolean][]).filter(t => t[2])
  const tab = tabs.some(t => t[0] === wanted) ? wanted : tabs[0][0]
  return (
    <>
      <div className="tabs" role="tablist">
        {tabs.map(([id, name]) => <button type="button" role="tab" key={id} aria-selected={tab === id} onClick={() => useStore.setState({ tab: id })}><Icon name={id} size={17} />{name}</button>)}
      </div>
      {tab === 'frame' && (
        <>
          <Section title={tr('Положение')}><Placement clip={clip} /></Section>
          <Section title={tr('Кадр')}>
            <Segmented label={tr('Заполнение')} value={clip.fit} onChange={fit => setClip(clip.id, { fit })} options={[['contain', tr('Вписать')], ['cover', tr('Заполнить')]]} />
            <Check label={tr('Отразить по горизонтали')} value={clip.flipX} onChange={flipX => setClip(clip.id, { flipX })} />
          </Section>
          {media && (
            <Section title={tr('Удаление фона')} folded active={!!clip.cutout}>
              <Check label={tr('Убрать фон за человеком')} value={!!clip.cutout} onChange={cutout => {
                setClip(clip.id, { cutout })
                if (cutout) void derive(media.id, 'cutout')
              }} />
              {clip.cutout && <Processing media={media} kind="cutout" onStop={() => setClip(clip.id, { cutout: false })} />}
              {clip.cutout && media.derived?.cutout?.status === 'ready' && <p className="hint">{tr('Новый фон поставьте на видеодорожку ниже или выберите цвет в настройках ролика.')}</p>}
            </Section>
          )}
          {media && <CropSettings clip={clip} media={media} />}
          {media && <ObjectSettings clip={clip} media={media} />}
          <KeySettings clip={clip} />
          {media && clip.kind === 'video' && <SteadySettings clip={clip} media={media} />}
          {clip.kind === 'video' && <TrackSettings clip={clip} />}
          {media && <EnlargeSettings clip={clip} media={media} />}
          <MaskSettings clip={clip} />
        </>
      )}
      {tab === 'color' && <><ColorSettings clip={clip} /><LutSettings clip={clip} /><EffectSettings clip={clip} /></>}
      {tab === 'speed' && <SpeedSettings clip={clip} />}
      {tab === 'speed' && media?.status === 'ready' && clip.kind === 'video' && <SmoothSettings clip={clip} media={media} />}
      {tab === 'sound' && media && (
        <>
        <Section title={tr('Звук')}>
          <AnimatedSlider clip={clip} prop="volume" label={tr('Громкость')} unit="%" factor={100} min={0} max={200} onChange={volume => setVolume(clip.id, volume)} />
          <KeyBar clip={clip} props={['volume']} hint={tr('Ключи меняют громкость по ходу клипа: поставьте ключ, сдвиньте курсор и измените её.')} />
          <Select label={tr('Обработка')} value={clip.voice ?? 'off'} options={[['off', tr('Нет')], ['clean', tr('Убрать шум')], ['studio', tr('Студийный звук')], ['vocals', tr('Только голос')], ['music', tr('Только музыка')]]} onChange={v => {
            const voice = v === 'off' ? undefined : (v as SoundVersion)
            setClip(clip.id, { voice })
            if (voice) void derive(media.id, voice)
          }} />
          {clip.voice && <Processing media={media} kind={clip.voice} onStop={() => setClip(clip.id, { voice: undefined })} />}
          {(clip.voice === 'clean' || clip.voice === 'studio') && <p className="hint">{tr('Для записей с речью. Музыку такая очистка портит.')}</p>}
          {clip.kind === 'video' && <DetachButton clip={clip} />}
        </Section>
        {clip.kind === 'audio' && <MusicSettings clip={clip} />}
        </>
      )}
      {tab === 'join' && (
        <>
          <JoinSettings clip={clip} track={track} />
          <Section title={clip.kind === 'audio' ? tr('Нарастание и затухание') : tr('Появление и исчезновение')}><Fades clip={clip} /></Section>
        </>
      )}
    </>
  )
}

function TextSettings({ clip, track }: { clip: TextClip; track: Track }) {
  const s = clip.style
  const set = (change: Parameters<typeof setStyle>[1]) => setStyle(clip.id, change)
  const [normal, bold] = FONTS[s.font] ?? [500, 700]
  return (
    <>
      <Section title={track.captions ? tr('Субтитр') : tr('Текст')}>
        <textarea aria-label={tr('Текст')} rows={3} value={clip.text} onChange={e => setText(clip.id, e.target.value)} />
        {!track.captions && <button type="button" className="quiet" onClick={() => prepareSpeech(clip.text)}>{tr('Озвучить этот текст')}</button>}
        {!track.captions && <button type="button" className="quiet" onClick={() => putBehind(clip)}>{tr('Поставить за человеком')}</button>}
        {track.captions && <p className="hint">{tr('Стиль и положение меняются сразу у всех субтитров.')}</p>}
      </Section>
      <Section title={tr('Шрифт')}>
        <Select label={tr('Шрифт')} value={s.font} onChange={font => set({ font, weight: s.weight >= 700 ? FONTS[font][1] : FONTS[font][0] })} options={Object.keys(FONTS).map(f => [f, f])} />
        <Slider label={tr('Размер')} min={2} max={40} step={0.5} factor={100} value={s.size} onChange={size => set({ size })} />
        <div className="chips">
          <button type="button" aria-pressed={s.weight === bold} onClick={() => set({ weight: s.weight === bold ? normal : bold })}>{tr('Жирный')}</button>
          <button type="button" aria-pressed={s.italic} onClick={() => set({ italic: !s.italic })}>{tr('Курсив')}</button>
          <button type="button" aria-pressed={s.uppercase} onClick={() => set({ uppercase: !s.uppercase })}>{tr('Прописные')}</button>
        </div>
        <Segmented label={tr('Выравнивание')} value={s.align} onChange={align => set({ align })} options={[['left', tr('Слева')], ['center', tr('Центр')], ['right', tr('Справа')]]} />
        <Slider label={tr('Ширина строки')} unit="%" factor={100} min={20} max={100} value={s.maxWidth} onChange={maxWidth => set({ maxWidth })} />
        <Slider label={tr('Между буквами')} min={-5} max={30} factor={100} value={s.letterSpacing} onChange={letterSpacing => set({ letterSpacing })} />
        <Slider label={tr('Между строками')} min={0.8} max={2} step={0.05} value={s.lineHeight} onChange={lineHeight => set({ lineHeight })} />
      </Section>
      <Section title={tr('Цвет')}>
        <Color label={tr('Текст')} value={s.color} onChange={color => set({ color })} />
        <Slider label={tr('Обводка')} min={0} max={30} factor={100} value={s.strokeWidth} onChange={strokeWidth => set({ strokeWidth })} />
        {s.strokeWidth > 0 && <Color label={tr('Цвет обводки')} value={s.strokeColor} onChange={strokeColor => set({ strokeColor })} />}
        <Slider label={tr('Тень')} unit="%" factor={100} min={0} max={100} value={s.shadow} onChange={shadow => set({ shadow })} />
        <Slider label={tr('Подложка')} unit="%" factor={100} min={0} max={100} value={s.boxOpacity} onChange={boxOpacity => set({ boxOpacity })} />
        {s.boxOpacity > 0 && <Color label={tr('Цвет подложки')} value={s.boxColor} onChange={boxColor => set({ boxColor })} />}
      </Section>
      <Section title={tr('Движение')}>
        <Select label={tr('Появление')} value={s.animation} onChange={animation => set({ animation })} options={[['none', tr('Сразу')], ['fade', tr('Проявить')], ['rise', tr('Снизу вверх')], ['pop', tr('Толчок')], ['type', tr('По буквам')]]} />
        {clip.words && (
          <>
            <Select label={tr('Звучащее слово')} value={s.activeWord} onChange={activeWord => set({ activeWord })} options={[['none', tr('Не выделять')], ['color', tr('Цветом')], ['box', tr('Плашкой')], ['reveal', tr('Слова по очереди')], ['light', tr('Загораются')]]} />
            {['color', 'box', 'light'].includes(s.activeWord) && <Color label={tr('Цвет выделения')} value={s.activeColor} onChange={activeColor => set({ activeColor })} />}
          </>
        )}
        {!track.captions && <Fades clip={clip} />}
      </Section>
      <Section title={tr('Положение')}><Placement clip={clip} plain={track.captions} /></Section>
    </>
  )
}
