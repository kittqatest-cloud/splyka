import { tr } from './lang.ts'
// Drawn for Splyka. Every sticker is a set of shapes on a field of 200 by 200; the white edge and the shadow are added to all of them.
const ink = '#241b2f'
const both = (d: string, fill: string, width = 7) => `<path d="${d}" fill="${fill}" stroke="${ink}" stroke-width="${width}" stroke-linejoin="round" stroke-linecap="round"/>`
const line = (d: string, color: string, width: number) => `<path d="${d}" fill="none" stroke="${ink}" stroke-width="${width + 13}" stroke-linecap="round" stroke-linejoin="round"/><path d="${d}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`
const shine = (d: string, width = 7) => `<path d="${d}" fill="none" stroke="#fff" stroke-opacity=".85" stroke-width="${width}" stroke-linecap="round"/>`
const star = (cx: number, cy: number, r: number, inner = 0.46, points = 5) => Array.from({ length: points * 2 }, (_, i) => {
  const a = (Math.PI * i) / points - Math.PI / 2
  const k = i % 2 ? r * inner : r
  return `${i ? 'L' : 'M'}${(cx + k * Math.cos(a)).toFixed(1)} ${(cy + k * Math.sin(a)).toFixed(1)}`
}).join('') + 'Z'

export const STICKERS: { name: string; body: string }[] = [
  { name: tr('Стрелка'), body: line('M38 52C58 128 104 150 158 140M126 104l36 35-43 27', '#ff5a3c', 15) },
  { name: tr('Стрелка вправо'), body: both('M24 82h80V48l72 52-72 52v-34H24z', '#ffc83d') + shine('M38 95h72') },
  { name: tr('Обводка'), body: line('M150 48C112 22 46 34 32 84c-14 52 38 84 84 78 52-6 72-52 56-90C160 44 120 30 84 36', '#ff3d6e', 11) },
  { name: tr('Подчёркивание'), body: line('M22 112c50-18 104-22 156-14M46 142c38-10 74-12 112-7', '#28c8b4', 12) },
  { name: tr('Сердце'), body: both('M100 168C44 128 24 98 32 68c8-32 50-36 68-4 18-32 60-28 68 4 8 30-12 60-68 100z', '#ff4d6d') + shine('M52 82c0-14 8-20 18-21') },
  { name: tr('Звезда'), body: both(star(100, 104, 82), '#ffd23f') + shine('M84 82l8-20') },
  { name: tr('Блёстки'), body: both(star(84, 108, 64, 0.28, 4), '#ffe27a') + both(star(150, 52, 32, 0.28, 4), '#ffffff', 6) + both(star(152, 150, 22, 0.28, 4), '#8be9ff', 6) },
  { name: tr('Галочка'), body: both('M100 24a76 76 0 1 0 .1 0z', '#35c46a') + line('M66 102l24 25 46-52', '#ffffff', 11) },
  { name: tr('Крестик'), body: both('M100 24a76 76 0 1 0 .1 0z', '#ff4b4b') + line('M72 72l56 56M128 72l-56 56', '#ffffff', 11) },
  { name: tr('Внимание'), body: both('M80 24h40l-8 92H88z', '#ff8a1f') + both('M100 134a20 20 0 1 0 .1 0z', '#ff8a1f') },
  { name: tr('Вопрос'), body: line('M66 72c0-44 72-46 72-4 0 30-36 30-36 62', '#4aa8ff', 20) + both('M102 158a14 14 0 1 0 .1 0z', '#4aa8ff', 6.5) },
  { name: tr('Молния'), body: both('M112 18 48 112h42l-14 72 74-104h-46z', '#ffd23f') + shine('M98 52l-22 34') },
  { name: tr('Огонь'), body: both('M100 16c10 36 56 54 56 104 0 38-26 62-56 62s-56-24-56-60c0-24 14-38 22-56 6 12 12 18 20 22 2-26 4-50 14-72z', '#ff6a2b') + both('M102 104c6 18 26 26 26 48 0 18-12 28-28 28s-28-10-28-28c0-20 22-26 30-48z', '#ffd23f', 0) },
  { name: tr('Корона'), body: both('M30 60l34 32 36-56 36 56 34-32-14 92H44z', '#ffc83d') + both('M46 152h108v18H46z', '#ff8a1f') + '<circle cx="100" cy="116" r="10" fill="#ff4d6d"/><circle cx="68" cy="124" r="7" fill="#4aa8ff"/><circle cx="132" cy="124" r="7" fill="#4aa8ff"/>' },
  { name: tr('Колокольчик'), body: both('M100 26c34 0 48 24 48 58 0 34 10 44 20 56H32c10-12 20-22 20-56 0-34 14-58 48-58z', '#ffc83d') + both('M80 146a20 20 0 0 0 40 0z', '#ff8a1f') + shine('M70 84c1-20 8-30 18-34') },
  { name: tr('Облачко'), body: both('M100 30c46 0 78 24 78 56s-32 56-78 56c-8 0-16-1-23-2l-37 30 8-42C32 118 22 104 22 86c0-32 32-56 78-56z', '#ffffff') },
  { name: tr('Взрыв'), body: both(star(100, 100, 90, 0.66, 12), '#ff5a3c') + both(star(100, 100, 62, 0.66, 12), '#ffd23f', 0) },
  { name: tr('Лупа'), body: line('M122 122l46 46', '#ff8a1f', 16) + '<path d="M84 26a56 56 0 1 0 .1 0z" fill="#bfeaff" fill-opacity=".45"/>' + line('M84 26a56 56 0 1 0 .1 0z', '#ffffff', 9) + shine('M54 74c2-14 10-22 22-26') },
  { name: tr('Конфетти'), body: [['#ff4d6d', 40, 46, 20], ['#ffd23f', 92, 30, -30], ['#4aa8ff', 150, 52, 45], ['#35c46a', 60, 104, 70], ['#ff8a1f', 118, 94, 10], ['#b678ff', 166, 118, -25], ['#28c8b4', 34, 156, -40], ['#ff4d6d', 92, 160, 35], ['#ffd23f', 144, 166, 80]].map(([c, x, y, a]) => `<rect x="${Number(x) - 13}" y="${Number(y) - 7}" width="26" height="14" rx="3" fill="${c}" stroke="${ink}" stroke-width="4.5" transform="rotate(${a} ${x} ${y})"/>`).join('') },
  { name: tr('Скотч'), body: `<path d="M20 78l160-22 6 44-160 22z" fill="#f5d98a" fill-opacity=".9"/><path d="M20 78l160-22M26 122l160-22" stroke="#c9a64e" stroke-width="3" stroke-dasharray="7 6"/>` },
]

export const stickerSvg = (body: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" width="1024" height="1024"><defs><filter id="e" x="-20%" y="-20%" width="140%" height="140%"><feMorphology in="SourceAlpha" operator="dilate" radius="5" result="w"/><feGaussianBlur in="w" stdDeviation="1" result="r"/><feComponentTransfer in="r" result="s"><feFuncA type="linear" slope="6" intercept="-2"/></feComponentTransfer><feFlood flood-color="#fff"/><feComposite in2="s" operator="in" result="edge"/><feDropShadow in="edge" dx="0" dy="3" stdDeviation="3" flood-opacity=".35" result="back"/><feMerge><feMergeNode in="back"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs><g filter="url(#e)" transform="translate(10 10) scale(.9)">${body}</g></svg>`

/** Turns a sticker into a picture file for the library. */
export async function stickerFile({ name, body }: { name: string; body: string }) {
  const img = new Image()
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(stickerSvg(body))}`
  await img.decode()
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 1024
  canvas.getContext('2d')!.drawImage(img, 0, 0, 1024, 1024)
  const blob = await new Promise<Blob | null>(done => canvas.toBlob(done, 'image/png'))
  if (!blob) throw new Error(tr('Не удалось нарисовать стикер.'))
  return new File([blob], tr('Стикер {0}.png', name), { type: 'image/png' })
}
