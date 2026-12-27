// Settings of a clip added in version 0.3: crop, cutting out an object, green screen, colour tables, effects, music under a voice.
import { useEffect, useRef, useState } from 'react'
import { clipEnd, sourceEnd } from '../../shared/timeline.ts'
import type { Crop, EffectKind, Lut, Media, MediaClip } from '../../shared/types.ts'
import { api } from '../api.ts'
import { player } from '../engine/player.ts'
import { detachSound, markBeats, report, setClip, startCutting, useStore } from '../store.ts'
import { Check, Color, Section, Segmented, Select, Slider } from './fields.tsx'
import { Icon } from './Icon.tsx'
import { CopyJob, lasts } from './Smart.tsx'
import { tr } from '../lang.ts'

const NONE: Crop = { left: 0, top: 0, right: 0, bottom: 0 }
const SHAPES: [string, number][] = [['16:9', 16 / 9], ['9:16', 9 / 16], ['1:1', 1], ['4:5', 4 / 5]]

export function CropSettings({ clip, media }: { clip: MediaClip; media: Media }) {
  const crop = clip.crop ?? NONE
  const save = (next: Crop, part: string) => setClip(clip.id, { crop: Object.values(next).some(v => v > 0.0005) ? next : undefined }, part)
  const opposite = { left: 'right', right: 'left', top: 'bottom', bottom: 'top' } as const
  const side = (name: keyof Crop, label: string) =>
    <Slider label={label} unit="%" factor={100} min={0} max={90} value={crop[name]} onChange={v => save({ ...crop, [name]: Math.min(v, 0.95 - crop[opposite[name]]) }, name)} />
  const shape = (ratio: number) => {
    const share = ratio / (media.width / media.height)
    const x = share < 1 ? (1 - share) / 2 : 0
    const y = share > 1 ? (1 - 1 / share) / 2 : 0
    save({ left: x, right: x, top: y, bottom: y }, 'shape')
  }
  return (
    <Section title={tr('Обрезка кадра')} folded active={!!clip.crop}>
      <div className="chips">
        <button type="button" aria-pressed={!clip.crop} onClick={() => save(NONE, 'shape')}>{tr('Весь кадр')}</button>
        {SHAPES.map(([name, ratio]) => <button type="button" key={name} onClick={() => shape(ratio)}>{name}</button>)}
      </div>
      {side('left', tr('Слева'))}
      {side('right', tr('Справа'))}
      {side('top', tr('Сверху'))}
      {side('bottom', tr('Снизу'))}
    </Section>
  )
}

export function ObjectSettings({ clip, media }: { clip: MediaClip; media: Media }) {
  const cutting = useStore(s => s.cutting?.clipId === clip.id)
  const seconds = clip.kind === 'image' ? 0 : sourceEnd(clip) - clip.offset
  const working = clip.larger?.how === 'object'
  return (
    <Section title={tr('Вырезать предмет')} folded active={working || !!media.alpha}>
      {working ? <CopyJob clip={clip} doing={tr('Вырезаю')} ready={tr('Поставить вырезанный предмет')} /> : clip.larger ? <p className="hint">{tr('Станет доступно, когда закончится другая обработка.')}</p> : cutting ? <p className="hint">{tr('Щёлкайте по предмету прямо на кадре.')}</p> : (
        <>
          <button type="button" className="wide" onClick={() => {
            if (player.time < clip.start || player.time > clipEnd(clip) - 0.04) player.seek(clip.start + Math.min(0.5, clip.duration / 2))
            startCutting(clip)
          }}>{tr('Выбрать предмет на кадре')}</button>
          <p className="hint">{tr('Щёлкните по машине, собаке или любой вещи, и она останется без фона.')} {seconds ? tr('Этот клип займёт {0}, монтировать в это время можно.', lasts(15 + seconds * 15)) : ''}</p>
        </>
      )}
    </Section>
  )
}

/** The colour that is met most often along the edges of the picture: there the screen is. */
function screenColour(clip: MediaClip) {
  const source = player.sourceFor(clip)
  if (!source) return '#00b140'
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 40
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(source.image, 0, 0, 40, 40)
  const { data } = ctx.getImageData(0, 0, 40, 40)
  const groups = new Map<number, number[]>()
  for (let y = 0; y < 40; y++) for (let x = 0; x < 40; x++) {
    if (x > 3 && x < 36 && y > 3) continue
    const i = (y * 40 + x) * 4
    const rgb = [data[i], data[i + 1], data[i + 2]]
    // Grey is never a screen.
    if (Math.max(...rgb) - Math.min(...rgb) < 40) continue
    const key = rgb.reduce((n, v) => n * 8 + (v >> 5), 0)
    const g = groups.get(key) ?? [0, 0, 0, 0]
    groups.set(key, [g[0] + 1, g[1] + rgb[0], g[2] + rgb[1], g[3] + rgb[2]])
  }
  const best = [...groups.values()].sort((a, b) => b[0] - a[0])[0]
  return best ? '#' + best.slice(1).map(v => Math.round(v / best[0]).toString(16).padStart(2, '0')).join('') : '#00b140'
}

export function KeySettings({ clip }: { clip: MediaClip }) {
  const key = clip.key
  const set = (change: Partial<NonNullable<typeof key>>) => setClip(clip.id, { key: { ...key!, ...change } }, Object.keys(change).join())
  const Dropper = (window as { EyeDropper?: new () => { open: () => Promise<{ sRGBHex: string }> } }).EyeDropper
  return (
    <Section title={tr('Зелёный фон')} folded active={!!key}>
      <Check label={tr('Сделать цвет прозрачным')} value={!!key} onChange={on => setClip(clip.id, { key: on ? { color: screenColour(clip), range: 0.3, soft: 0.2 } : undefined })} />
      {key && (
        <>
          <Color label={tr('Цвет фона')} value={key.color} onChange={color => set({ color })} />
          {Dropper && <button type="button" className="quiet" onClick={() => new Dropper().open().then(c => set({ color: c.sRGBHex }), () => {})}>{tr('Взять цвет с кадра')}</button>}
          <Slider label={tr('Сила')} unit="%" factor={100} min={0} max={100} value={key.range} onChange={range => set({ range })} />
          <Slider label={tr('Мягкий край')} unit="%" factor={100} min={0} max={100} value={key.soft} onChange={soft => set({ soft })} />
        </>
      )}
      <p className="hint">{key ? tr('Если фон виден пятнами, добавьте силы. Если пропадает сам человек, убавьте.') : tr('Для съёмки на зелёном или синем полотне. Цвет найдётся сам.')}</p>
    </Section>
  )
}

export function LutSettings({ clip }: { clip: MediaClip }) {
  const [list, setList] = useState<{ id: string; name: string }[]>([])
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => void api.luts().then(setList, report), [])
  const lut = clip.lut
  const known = lut && !list.some(l => l.id === lut.id) ? [...list, lut] : list
  const choose = (id: string) => {
    const found = known.find(l => l.id === id)
    setClip(clip.id, { lut: found && { id: found.id, name: found.name, strength: lut?.strength ?? 1 } as Lut })
  }
  return (
    <Section title={tr('Фильтр LUT')} folded active={!!lut}>
      <Select label={tr('Фильтр')} value={lut?.id ?? ''} onChange={choose} options={[['', tr('Нет')], ...known.map((l): [string, string] => [l.id, l.name])]} />
      {lut && <Slider label={tr('Сила')} unit="%" factor={100} min={0} max={100} value={lut.strength} onChange={strength => setClip(clip.id, { lut: { ...lut, strength } }, 'strength')} />}
      <button type="button" className="quiet" onClick={() => input.current!.click()}>{tr('Добавить файл .cube')}</button>
      {lut && <button type="button" className="quiet" onClick={() => {
        setClip(clip.id, { lut: undefined })
        setList(l => l.filter(x => x.id !== lut.id))
        void api.removeLut(lut.id).catch(report)
      }}>{tr('Удалить этот фильтр')}</button>}
      <input ref={input} type="file" hidden accept=".cube" onChange={e => {
        const file = e.target.files?.[0]
        e.target.value = ''
        if (file) void api.addLut(file).then(added => {
          setList(l => [...l.filter(x => x.id !== added.id), added])
          setClip(clip.id, { lut: { ...added, strength: 1 } })
        }).catch(report)
      }} />
      {!list.length && <p className="hint">{tr('Готовые цветовые фильтры для видео. Такие файлы продаются и раздаются бесплатно на многих сайтах.')}</p>}
    </Section>
  )
}

const EFFECTS: [EffectKind | 'none', string][] = [['none', tr('Нет')], ['grain', tr('Зерно')], ['vhs', tr('Кассета')], ['glitch', tr('Сбой')], ['split', tr('Цветной сдвиг')], ['shake', tr('Тряска')], ['blur', tr('Размытие')], ['pixels', tr('Пиксели')]]

export function EffectSettings({ clip }: { clip: MediaClip }) {
  const effect = clip.effect
  return (
    <Section title={tr('Эффект')} folded active={!!effect}>
      <div className="chips">
        {EFFECTS.map(([kind, name]) => <button type="button" key={kind} aria-pressed={(effect?.kind ?? 'none') === kind} onClick={() => setClip(clip.id, { effect: kind === 'none' ? undefined : { kind, amount: effect?.amount ?? 0.5 } })}>{name}</button>)}
      </div>
      {effect && <Slider label={tr('Сила')} unit="%" factor={100} min={0} max={100} value={effect.amount} onChange={amount => setClip(clip.id, { effect: { ...effect, amount } }, 'amount')} />}
      {effect && <p className="hint">{tr('Чтобы эффект был только в одном месте, разрежьте клип и включите его на нужном куске.')}</p>}
    </Section>
  )
}

/** Tools for music: giving way to a voice and markers on the beat. */
export function MusicSettings({ clip }: { clip: MediaClip }) {
  const [every, setEvery] = useState(4)
  const [busy, setBusy] = useState(false)
  return (
    <>
      <Section title={tr('Музыка под речь')} active={clip.duck !== undefined}>
        <Check label={tr('Приглушать, когда говорят')} value={clip.duck !== undefined} onChange={on => setClip(clip.id, { duck: on ? 0.2 : undefined })} />
        {clip.duck !== undefined && <Slider label={tr('Оставить')} unit="%" factor={100} min={0} max={90} value={clip.duck} onChange={duck => setClip(clip.id, { duck }, 'duck')} />}
        <p className="hint">{tr('Музыка сама становится тише под голос на других дорожках и возвращается в паузах. Точнее всего это работает, когда речь распознана в разделе «По тексту».')}</p>
      </Section>
      <Section title={tr('Ритм')} folded>
        <Segmented label={tr('Метка на каждый')} value={every} onChange={setEvery} options={[[1, tr('1-й')], [2, tr('2-й')], [4, tr('4-й')]]} />
        <button type="button" className="wide" disabled={busy} onClick={() => {
          setBusy(true)
          void markBeats(clip, every).finally(() => setBusy(false))
        }}>{busy ? tr('Слушаю…') : tr('Расставить метки по ритму')}</button>
        <p className="hint">{tr('Клипы прилипают к меткам, и склейки попадают в удар.')}</p>
      </Section>
    </>
  )
}

export const DetachButton = ({ clip }: { clip: MediaClip }) => <button type="button" className="quiet" onClick={() => detachSound(clip)}><Icon name="detach" size={16} />{tr('Отделить звук от видео')}</button>
