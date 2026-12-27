import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { Grade, MediaClip } from '../../shared/types.ts'
import { applyEffects } from '../engine/effects.ts'
import { player } from '../engine/player.ts'
import { LOOKS, plainGrade } from '../presets.ts'
import { setClip } from '../store.ts'
import { Section, Slider } from './fields.tsx'
import { tr } from '../lang.ts'

const WIDTH = 116
const HEIGHT = 66
const small = document.createElement('canvas')

export function ColorSettings({ clip }: { clip: MediaClip }) {
  const grade = clip.color ?? plainGrade()
  const list = useRef<HTMLDivElement>(null)
  const loads = useSyncExternalStore(player.subscribe, player.getLoads)
  const [tries, again] = useState(0)
  useEffect(() => {
    // Every look is shown on the current frame of this very clip.
    const source = player.sourceFor(clip)
    // The video is on its way to another moment. Then the pictures are drawn a little later.
    if (!source) {
      const timer = setTimeout(() => again(n => n + 1), 250)
      return () => clearTimeout(timer)
    }
    small.width = WIDTH * 2
    small.height = HEIGHT * 2
    const k = Math.max(small.width / source.width, small.height / source.height)
    const [w, h] = [source.width * k, source.height * k]
    small.getContext('2d')!.drawImage(source.image, (small.width - w) / 2, (small.height - h) / 2, w, h)
    list.current!.querySelectorAll('canvas').forEach((canvas, i) => {
      const done = applyEffects({ image: small, width: small.width, height: small.height }, small.width, small.height, { color: LOOKS[i].grade })
      const ctx = canvas.getContext('2d')!
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      ctx.drawImage(done.canvas, 0, 0, done.width, done.height, 0, 0, canvas.width, canvas.height)
    })
  }, [clip.id, clip.cutout, loads, tries])

  const same = (g: Grade) => (Object.keys(g) as (keyof Grade)[]).every(k => Math.abs(g[k] - grade[k]) < 1e-6)
  const row = (label: string, key: keyof Grade, min = -100) =>
    <Slider label={label} factor={100} min={min} max={100} value={grade[key]} onChange={v => setClip(clip.id, { color: { ...grade, [key]: v } }, key)} />
  return (
    <>
      <Section title={tr('Стиль')}>
        <div className="presets looks" ref={list}>
          {LOOKS.map(l => (
            <button type="button" key={l.name} className="preset" aria-pressed={same(l.grade)} onClick={() => setClip(clip.id, { color: l.grade })}>
              <canvas width={WIDTH * 2} height={HEIGHT * 2} />{l.name}
            </button>
          ))}
        </div>
      </Section>
      <Section title={tr('Свет')}>
        {row(tr('Яркость'), 'exposure')}
        {row(tr('Контраст'), 'contrast')}
        {row(tr('Светлые места'), 'highlights')}
        {row(tr('Тени'), 'shadows')}
        {row(tr('Дымка'), 'fade', 0)}
      </Section>
      <Section title={tr('Цвет')}>
        {row(tr('Насыщенность'), 'saturation')}
        {row(tr('Теплота'), 'temperature')}
        {row(tr('Оттенок'), 'tint')}
        {row(tr('Бирюза и оранж'), 'split', 0)}
      </Section>
      <Section title={tr('Детали')}>
        {row(tr('Резкость'), 'sharpen', 0)}
        {row(tr('Тёмные края'), 'vignette', 0)}
      </Section>
    </>
  )
}
