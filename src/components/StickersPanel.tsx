import { useState } from 'react'
import { STICKERS, stickerFile, stickerSvg } from '../stickers.ts'
import { addSticker, report } from '../store.ts'
import { tr } from '../lang.ts'

const pictures = STICKERS.map(s => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(stickerSvg(s.body))}`)

export function StickersPanel() {
  const [busy, setBusy] = useState(-1)
  return (
    <>
      <p className="hint">{tr('Стикер появится там, где стоит курсор. Его можно двигать, крутить и привязать к объекту.')}</p>
      <div className="stickers">
        {STICKERS.map((s, i) => (
          <button type="button" key={s.name} title={s.name} aria-label={tr('Стикер «{0}»', s.name)} disabled={busy >= 0} onClick={() => {
            setBusy(i)
            void stickerFile(s).then(addSticker).catch(report).finally(() => setBusy(-1))
          }}><img src={pictures[i]} alt="" /></button>
        ))}
      </div>
    </>
  )
}
