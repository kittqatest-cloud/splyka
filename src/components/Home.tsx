import { useEffect, useState } from 'react'
import mark from '../../brand/splyka-mark.svg'
import type { Aspect, ProjectSummary } from '../../shared/types.ts'
import { api } from '../api.ts'
import { createProject, openStorage, report } from '../store.ts'
import { clock } from './fields.tsx'
import { IconButton } from './Icon.tsx'

const FORMATS: [Aspect, string, string][] = [
  ['9:16', 'Вертикальный', 'Reels, Shorts, TikTok'],
  ['16:9', 'Горизонтальный', 'YouTube, экран'],
  ['1:1', 'Квадрат', 'Лента'],
  ['4:5', 'Портрет', 'Лента Instagram'],
]

export function Logo() {
  return <span className="logo"><img src={mark} alt="" width="26" height="27" />Splyka</span>
}

export function Home() {
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null)
  const load = () => api.projects().then(setProjects, report)
  useEffect(() => void load(), [])

  const remove = async (p: ProjectSummary) => {
    if (!confirm(`Убрать проект «${p.name}»? Файл проекта останется в папке data/trash.`)) return
    await api.removeProject(p.id).catch(report)
    load()
  }

  return (
    <main className="home">
      <header><Logo /><button type="button" className="quiet" onClick={openStorage}>Место на диске</button></header>
      <h1>Новый ролик</h1>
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
          <h2>Проекты</h2>
          <ul className="projects">
            {projects.map(p => (
              <li key={p.id}>
                <a href={`#/p/${p.id}`}>
                  <span className="cover">
                    {p.cover ? <img src={`/api/projects/${p.id}/cover?${p.updatedAt}`} alt="" loading="lazy" /> : <i style={{ aspectRatio: p.aspect.replace(':', '/') }} />}
                    <span>{clock(p.duration)}</span>
                  </span>
                  <b>{p.name}</b>
                  <small>{p.aspect}, <time>{new Date(p.updatedAt).toLocaleString('ru', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</time></small>
                </a>
                <IconButton icon="trash" size={16} label={`Убрать проект «${p.name}»`} onClick={() => remove(p)} />
              </li>
            ))}
          </ul>
        </>
      )}
    </main>
  )
}
