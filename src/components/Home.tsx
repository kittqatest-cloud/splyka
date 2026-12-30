import { useEffect, useState } from 'react'
import mark from '../../brand/splyka-mark.svg'
import type { Aspect, ProjectSummary } from '../../shared/types.ts'
import { api } from '../api.ts'
import { onPhone } from '../device.ts'
import { createProject, notify, openStorage, report } from '../store.ts'
import { clock } from './fields.tsx'
import { AutoCard } from './AutoDialog.tsx'
import { Icon, IconButton } from './Icon.tsx'
import { PhoneDialog } from './PhoneDialog.tsx'
import { lang, locale, setLang, tr } from '../lang.ts'

const FORMATS: [Aspect, string, string][] = [
  ['9:16', tr('Вертикальный'), 'Reels, Shorts, TikTok'],
  ['16:9', tr('Горизонтальный'), tr('YouTube, экран')],
  ['1:1', tr('Квадрат'), tr('Лента')],
  ['4:5', tr('Портрет'), tr('Лента Instagram')],
]

export function Logo() {
  return <span className="logo"><img src={mark} alt="" width="26" height="27" />Splyka</span>
}

export function Home() {
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null)
  const [pairing, setPairing] = useState(false)
  // Unknown until the server answers, so that the button does not flash.
  const [shortcut, setShortcut] = useState<'made' | 'none' | 'making' | null>(null)
  const load = () => api.projects().then(setProjects, report)
  useEffect(() => {
    void load()
    if (!onPhone) api.shortcut().then(r => setShortcut(r.made ? 'made' : 'none'), () => {})
  }, [])
  const makeShortcut = () => {
    setShortcut('making')
    api.makeShortcut().then(() => {
      setShortcut('made')
      notify(tr('Ярлык Splyka Editor появился на рабочем столе.'))
    }, error => {
      setShortcut('none')
      report(error)
    })
  }

  const remove = async (p: ProjectSummary) => {
    if (!confirm(tr('Убрать проект «{0}»? Он останется в корзине Splyka.', p.name))) return
    await api.removeProject(p.id).catch(report)
    load()
  }

  return (
    <main className="home">
      <header><Logo /><span><button type="button" className="quiet" lang={lang === 'ru' ? 'en' : 'ru'} onClick={() => setLang(lang === 'ru' ? 'en' : 'ru')}>{lang === 'ru' ? 'English' : 'Русский'}</button>{!onPhone && <>{(shortcut === 'none' || shortcut === 'making') && <button type="button" className="quiet" disabled={shortcut === 'making'} title={tr('На рабочем столе, для быстрого запуска')} onClick={makeShortcut}>{tr('Создать ярлык')}</button>}<button type="button" className="quiet" onClick={openStorage}>{tr('Место на диске')}</button><button type="button" onClick={() => setPairing(true)}><Icon name="phone" size={16} />{tr('С телефона')}</button></>}</span></header>
      {pairing && <PhoneDialog onClose={() => setPairing(false)} />}
      <h1>{tr('Новый ролик')}</h1>
      <AutoCard />
      <div className="formats">
        {FORMATS.map(([aspect, name, hint]) => (
          <button type="button" key={aspect} onClick={() => createProject(aspect).catch(report)}>
            <span className="shape"><i style={{ aspectRatio: aspect.replace(':', '/') }}>{aspect}</i></span>
            <b>{name}</b>
            <small>{hint}</small>
          </button>
        ))}
      </div>
      {projects && projects.length > 0 && (
        <>
          <h2>{tr('Проекты')}</h2>
          <ul className="projects">
            {projects.map(p => (
              <li key={p.id}>
                <a href={`#/p/${p.id}`}>
                  <span className="cover">
                    {p.cover ? <img src={`/api/projects/${p.id}/cover?${p.updatedAt}`} alt="" loading="lazy" /> : <i style={{ aspectRatio: p.aspect.replace(':', '/') }} />}
                    <span>{clock(p.duration)}</span>
                  </span>
                  <b>{p.name}</b>
                  <small>{p.aspect}, <time>{new Date(p.updatedAt).toLocaleString(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</time></small>
                </a>
                <IconButton icon="trash" size={16} label={tr('Убрать проект «{0}»', p.name)} onClick={() => remove(p)} />
              </li>
            ))}
          </ul>
        </>
      )}
    </main>
  )
}
