import { findClip, previousClip, sourceEnd, transitionInto } from '../../shared/timeline.ts'
import type { Animated, Direction, Mask, MaskShape, MediaClip, Project, SoundVersion, TextClip, Track, Transition } from '../../shared/types.ts'
import { player } from '../engine/player.ts'
import { FONTS } from '../fonts.ts'
import { MASK_NAMES, newMask, TRANSITIONS } from '../presets.ts'
import {
  clearMarkers, derive, edit, reframe, resetTransform, setAllTransitions, setClip, setPace, setProject, setStyle, setText, setTransform, setVolume, updateClip, useStore, type ClipTab,
} from '../store.ts'
import { CropSettings, DetachButton, EffectSettings, KeySettings, LutSettings, MusicSettings, ObjectSettings } from './Extras.tsx'
import { ColorSettings } from './Looks.tsx'
import { AnimatedSlider, KeyBar, SpeedCurve } from './Motion.tsx'
import { Processing } from './Processing.tsx'
import { EnlargeSettings, FollowSettings, SmoothSettings, SteadySettings, TrackSettings } from './Smart.tsx'
import { prepareSpeech } from './VoicePanel.tsx'
import { Icon } from './Icon.tsx'
import { SheetClose } from './SidePanel.tsx'
import { Check, Color, Section, Segmented, Select, Slider } from './fields.tsx'

export function Inspector() {
  const project = useStore(s => s.project)!
  const selection = useStore(s => s.selection)
  const found = selection.length === 1 ? findClip(project, selection[0]) : undefined
  const sheet = useStore(s => s.sheet)
  return (
    <aside className="inspector" aria-label="Настройки" data-sheet={sheet === 'settings' || undefined}>
      <SheetClose />
      {selection.length > 1 ? <p className="hint">Выделено клипов: {selection.length}. Их можно двигать, дублировать и удалять вместе.</p>
        : !found ? <ProjectSettings />
          : found.clip.type === 'text' ? <TextSettings key={found.clip.id} clip={found.clip} track={found.track} />
            : <MediaSettings key={found.clip.id} clip={found.clip} track={found.track} />}
    </aside>
  )
}

function ProjectSettings() {
  const project = useStore(s => s.project)!
  const shapes = ([['9:16', 'вертикальная'], ['1:1', 'квадрат'], ['4:5', 'для ленты'], ['16:9', 'горизонтальная']] as [Project['aspect'], string][]).filter(([aspect]) => aspect !== project.aspect)
  const filled = project.tracks.some(t => t.kind === 'video' && t.clips.length)
  return (
    <>
    <Section title="Ролик">
      <Select label="Формат" value={project.aspect} onChange={aspect => setProject({ aspect })} options={[['9:16', '9:16'], ['16:9', '16:9'], ['1:1', '1:1'], ['4:5', '4:5']]} />
      <Select label="Кадров в секунду" value={project.fps} onChange={fps => setProject({ fps })} options={[[24, '24'], [25, '25'], [30, '30'], [50, '50'], [60, '60']]} />
      <Segmented label="Поля вокруг видео" value={project.backdrop ?? 'none'} onChange={v => setProject({ backdrop: v === 'none' ? undefined : v })} options={[['none', 'Цвет'], ['blur', 'Размытие']]} />
      {project.backdrop !== 'blur' && <Color label="Цвет полей" value={project.background} onChange={background => setProject({ background })} />}
      {!!project.markers?.length && <button type="button" className="quiet" onClick={clearMarkers}>Убрать все метки ({project.markers.length})</button>}
      <p className="hint">Выделите клип, чтобы изменить его размер, скорость, звук или стиль.</p>
    </Section>
    {filled && (
      <Section title="Версия другого формата">
        <div className="chips">
          {shapes.map(([aspect, name]) => <button type="button" key={aspect} onClick={() => reframe(aspect, name)}>{aspect}</button>)}
        </div>
        <p className="hint">Получится копия проекта, где человек остаётся в кадре. Этот проект не изменится.</p>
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
      {!plain && <KeyBar clip={clip} props={PLACE} hint="Поставьте ключ ромбом, сдвиньте курсор и измените значение: клип сам перейдёт от одного к другому." />}
      <AnimatedSlider {...common} prop="scale" label="Масштаб" unit="%" factor={100} min={5} max={400} onChange={scale => setTransform(clip.id, { scale }, 'scale')} />
      <AnimatedSlider {...common} prop="x" label="По горизонтали" unit="%" factor={100} min={-100} max={100} onChange={x => setTransform(clip.id, { x }, 'x')} />
      <AnimatedSlider {...common} prop="y" label="По вертикали" unit="%" factor={100} min={-100} max={100} onChange={y => setTransform(clip.id, { y }, 'y')} />
      <AnimatedSlider {...common} prop="rotation" label="Поворот" unit="°" min={-180} max={180} onChange={rotation => setTransform(clip.id, { rotation }, 'rotation')} />
      <AnimatedSlider {...common} prop="opacity" label="Видимость" unit="%" factor={100} min={0} max={100} onChange={opacity => setTransform(clip.id, { opacity }, 'opacity')} />
      {!plain && <FollowSettings clip={clip} />}
      <button type="button" className="quiet" onClick={() => resetTransform(clip.id)}>Сбросить положение{!plain && clip.keys ? ' и ключи' : ''}</button>
    </>
  )
}

function MaskSettings({ clip }: { clip: MediaClip }) {
  const mask = clip.mask
  const set = (change: Partial<Mask>) => setClip(clip.id, { mask: { ...mask!, ...change } }, Object.keys(change).join())
  const sized = mask && mask.shape !== 'line'
  return (
    <Section title="Маска" folded active={!!clip.mask}>
      <Select label="Форма" value={mask?.shape ?? 'none'} onChange={shape => setClip(clip.id, { mask: shape === 'none' ? undefined : mask ? { ...mask, shape } : newMask(shape) })}
        options={[['none', 'Нет'], ...Object.entries(MASK_NAMES)] as [MaskShape | 'none', string][]} />
      {mask && (
        <>
          {sized && mask.shape !== 'band' && <Slider label="Ширина" unit="%" factor={100} min={2} max={200} value={mask.width} onChange={width => set({ width })} />}
          {sized && <Slider label="Высота" unit="%" factor={100} min={2} max={200} value={mask.height} onChange={height => set({ height })} />}
          <Slider label="По горизонтали" unit="%" factor={100} min={-100} max={100} value={mask.x} onChange={x => set({ x })} />
          <Slider label="По вертикали" unit="%" factor={100} min={-100} max={100} value={mask.y} onChange={y => set({ y })} />
          <Slider label="Поворот" unit="°" min={-180} max={180} value={mask.rotation} onChange={rotation => set({ rotation })} />
          <Slider label="Мягкий край" unit="%" factor={100} min={0} max={100} value={mask.feather} onChange={feather => set({ feather })} />
          {mask.shape === 'rect' && <Slider label="Скругление" unit="%" factor={100} min={0} max={100} value={mask.round} onChange={round => set({ round })} />}
          <Check label="Скрыть то, что внутри" value={mask.invert} onChange={invert => set({ invert })} />
        </>
      )}
    </Section>
  )
}

function SpeedSettings({ clip }: { clip: MediaClip }) {
  const curved = !!clip.curve
  return (
    <Section title="Скорость">
      <Segmented label="Режим" value={curved ? 'curve' : 'even'} options={[['even', 'Ровная'], ['curve', 'Кривая']]} onChange={v => {
        if (v === 'even') setPace(clip.id, clip.speed)
        else if (!curved) setPace(clip.id, [clip.offset, (clip.offset + sourceEnd(clip)) / 2, sourceEnd(clip)].map(s => ({ s, v: clip.speed })))
      }} />
      {curved ? <SpeedCurve clip={clip} /> : (
        <>
          <Slider label="Скорость" unit="x" min={0.1} max={8} step={0.05} value={clip.speed} onChange={speed => setPace(clip.id, speed)} />
          <div className="chips">
            {[0.5, 1, 1.5, 2, 4].map(s => <button type="button" key={s} aria-pressed={clip.speed === s} onClick={() => setPace(clip.id, s)}>{s}x</button>)}
          </div>
        </>
      )}
      <p className="hint">Клип длится {clip.duration.toFixed(1).replace('.', ',')} с. Высота голоса не меняется.</p>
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
    <Section title="Переход от предыдущего клипа">
      {!touching ? <p className="hint">Перед этим клипом на дорожке ничего нет или остался промежуток. Придвиньте клипы вплотную.</p> : (
        <>
          <div className="chips joins">
            <button type="button" aria-pressed={!clip.transition} onClick={() => setClip(clip.id, { transition: undefined })}>Нет</button>
            {(sound ? [['dissolve', 'Плавный стык'] as const] : TRANSITIONS).map(([type, name]) => <button type="button" key={type} aria-pressed={clip.transition?.type === type} onClick={() => set({ type })}>{name}</button>)}
          </div>
          {clip.transition && active && (
            <>
              <Slider label="Длина" unit="с" min={0.1} max={3} step={0.1} value={current.duration} onChange={duration => set({ duration })} />
              {active.half * 2 < current.duration - 0.01 && <p className="hint">Сейчас {(active.half * 2).toFixed(1).replace('.', ',')} с: переход не может быть длиннее самого короткого из двух клипов.</p>}
              {(current.type === 'slide' || current.type === 'wipe') && !sound && <Select<Direction> label="Куда" value={current.direction} onChange={direction => set({ direction })} options={[['left', 'Влево'], ['right', 'Вправо'], ['up', 'Вверх'], ['down', 'Вниз']]} />}
              <button type="button" className="quiet" onClick={() => {
                player.seek(clip.start - active.half - 0.5)
                player.play()
              }}>Посмотреть</button>
              <button type="button" className="quiet" onClick={() => setAllTransitions(track.id, clip.transition!)}>Поставить на все стыки дорожки</button>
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
      <Slider label="Плавное начало" unit="с" min={0} max={max} step={0.1} value={Math.min(max, clip.fadeIn)} onChange={v => change('fadeIn', v)} />
      <Slider label="Плавный конец" unit="с" min={0} max={max} step={0.1} value={Math.min(max, clip.fadeOut)} onChange={v => change('fadeOut', v)} />
    </>
  )
}

function MediaSettings({ clip, track }: { clip: MediaClip; track: Track }) {
  const media = useStore(s => s.media.find(m => m.id === clip.mediaId))
  const wanted = useStore(s => s.tab)
  const tabs = ([['frame', 'Кадр', clip.kind !== 'audio'], ['color', 'Цвет', clip.kind !== 'audio'], ['speed', 'Скорость', clip.kind !== 'image'], ['sound', 'Звук', clip.kind !== 'image' && !!media?.hasAudio], ['join', 'Стык', true]] as [ClipTab, string, boolean][]).filter(t => t[2])
  const tab = tabs.some(t => t[0] === wanted) ? wanted : tabs[0][0]
  return (
    <>
      <div className="tabs" role="tablist">
        {tabs.map(([id, name]) => <button type="button" role="tab" key={id} aria-selected={tab === id} onClick={() => useStore.setState({ tab: id })}><Icon name={id} size={17} />{name}</button>)}
      </div>
      {tab === 'frame' && (
        <>
          <Section title="Положение"><Placement clip={clip} /></Section>
          <Section title="Кадр">
            <Segmented label="Заполнение" value={clip.fit} onChange={fit => setClip(clip.id, { fit })} options={[['contain', 'Вписать'], ['cover', 'Заполнить']]} />
            <Check label="Отразить по горизонтали" value={clip.flipX} onChange={flipX => setClip(clip.id, { flipX })} />
          </Section>
          {media && (
            <Section title="Удаление фона" folded active={!!clip.cutout}>
              <Check label="Убрать фон за человеком" value={!!clip.cutout} onChange={cutout => {
                setClip(clip.id, { cutout })
                if (cutout) void derive(media.id, 'cutout')
              }} />
              {clip.cutout && <Processing media={media} kind="cutout" onStop={() => setClip(clip.id, { cutout: false })} />}
              {clip.cutout && media.derived?.cutout?.status === 'ready' && <p className="hint">Новый фон поставьте на видеодорожку ниже или выберите цвет в настройках ролика.</p>}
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
        <Section title="Звук">
          <AnimatedSlider clip={clip} prop="volume" label="Громкость" unit="%" factor={100} min={0} max={200} onChange={volume => setVolume(clip.id, volume)} />
          <KeyBar clip={clip} props={['volume']} hint="Ключи меняют громкость по ходу клипа: поставьте ключ, сдвиньте курсор и измените её." />
          <Select label="Обработка" value={clip.voice ?? 'off'} options={[['off', 'Нет'], ['clean', 'Убрать шум'], ['studio', 'Студийный звук'], ['vocals', 'Только голос'], ['music', 'Только музыка']]} onChange={v => {
            const voice = v === 'off' ? undefined : (v as SoundVersion)
            setClip(clip.id, { voice })
            if (voice) void derive(media.id, voice)
          }} />
          {clip.voice && <Processing media={media} kind={clip.voice} onStop={() => setClip(clip.id, { voice: undefined })} />}
          {(clip.voice === 'clean' || clip.voice === 'studio') && <p className="hint">Для записей с речью. Музыку такая очистка портит.</p>}
          {clip.kind === 'video' && <DetachButton clip={clip} />}
        </Section>
        {clip.kind === 'audio' && <MusicSettings clip={clip} />}
        </>
      )}
      {tab === 'join' && (
        <>
          <JoinSettings clip={clip} track={track} />
          <Section title={clip.kind === 'audio' ? 'Нарастание и затухание' : 'Появление и исчезновение'}><Fades clip={clip} /></Section>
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
      <Section title={track.captions ? 'Субтитр' : 'Текст'}>
        <textarea aria-label="Текст" rows={3} value={clip.text} onChange={e => setText(clip.id, e.target.value)} />
        {!track.captions && <button type="button" className="quiet" onClick={() => prepareSpeech(clip.text)}>Озвучить этот текст</button>}
        {track.captions && <p className="hint">Стиль и положение меняются сразу у всех субтитров.</p>}
      </Section>
      <Section title="Шрифт">
        <Select label="Шрифт" value={s.font} onChange={font => set({ font, weight: s.weight >= 700 ? FONTS[font][1] : FONTS[font][0] })} options={Object.keys(FONTS).map(f => [f, f])} />
        <Slider label="Размер" min={2} max={40} step={0.5} factor={100} value={s.size} onChange={size => set({ size })} />
        <div className="chips">
          <button type="button" aria-pressed={s.weight === bold} onClick={() => set({ weight: s.weight === bold ? normal : bold })}>Жирный</button>
          <button type="button" aria-pressed={s.italic} onClick={() => set({ italic: !s.italic })}>Курсив</button>
          <button type="button" aria-pressed={s.uppercase} onClick={() => set({ uppercase: !s.uppercase })}>Прописные</button>
        </div>
        <Segmented label="Выравнивание" value={s.align} onChange={align => set({ align })} options={[['left', 'Слева'], ['center', 'Центр'], ['right', 'Справа']]} />
        <Slider label="Ширина строки" unit="%" factor={100} min={20} max={100} value={s.maxWidth} onChange={maxWidth => set({ maxWidth })} />
        <Slider label="Между буквами" min={-5} max={30} factor={100} value={s.letterSpacing} onChange={letterSpacing => set({ letterSpacing })} />
        <Slider label="Между строками" min={0.8} max={2} step={0.05} value={s.lineHeight} onChange={lineHeight => set({ lineHeight })} />
      </Section>
      <Section title="Цвет">
        <Color label="Текст" value={s.color} onChange={color => set({ color })} />
        <Slider label="Обводка" min={0} max={30} factor={100} value={s.strokeWidth} onChange={strokeWidth => set({ strokeWidth })} />
        {s.strokeWidth > 0 && <Color label="Цвет обводки" value={s.strokeColor} onChange={strokeColor => set({ strokeColor })} />}
        <Slider label="Тень" unit="%" factor={100} min={0} max={100} value={s.shadow} onChange={shadow => set({ shadow })} />
        <Slider label="Подложка" unit="%" factor={100} min={0} max={100} value={s.boxOpacity} onChange={boxOpacity => set({ boxOpacity })} />
        {s.boxOpacity > 0 && <Color label="Цвет подложки" value={s.boxColor} onChange={boxColor => set({ boxColor })} />}
      </Section>
      <Section title="Движение">
        <Select label="Появление" value={s.animation} onChange={animation => set({ animation })} options={[['none', 'Сразу'], ['fade', 'Проявить'], ['rise', 'Снизу вверх'], ['pop', 'Толчок'], ['type', 'По буквам']]} />
        {clip.words && (
          <>
            <Select label="Звучащее слово" value={s.activeWord} onChange={activeWord => set({ activeWord })} options={[['none', 'Не выделять'], ['color', 'Цветом'], ['box', 'Плашкой'], ['reveal', 'Слова по очереди'], ['light', 'Загораются']]} />
            {['color', 'box', 'light'].includes(s.activeWord) && <Color label="Цвет выделения" value={s.activeColor} onChange={activeColor => set({ activeColor })} />}
          </>
        )}
        {!track.captions && <Fades clip={clip} />}
      </Section>
      <Section title="Положение"><Placement clip={clip} plain={track.captions} /></Section>
    </>
  )
}
