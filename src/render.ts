// The page without an interface that exports a project for a phone, see server/render.ts.
import type { Media, Project, RenderJob, RenderOptions } from '../shared/types.ts'
import { api } from './api.ts'
import { exportProject } from './engine/exporter.ts'

export async function renderFor(id: string) {
  try {
    const { projectId, options } = await api.renderJob(id) as RenderJob & { projectId: string; options: RenderOptions }
    const [project, media]: [Project, Media[]] = await Promise.all([api.project(projectId), api.media()])
    const abort = new AbortController()
    let last = 0
    const result = await exportProject(project, media, options, (progress, stage) => {
      if (performance.now() - last < 400) return
      last = performance.now()
      void api.reportRender(id, { progress, stage }).then(({ go }) => go || abort.abort())
    }, abort.signal)
    await api.reportRender(id, { result })
  } catch (error) {
    await api.reportRender(id, { error: error instanceof Error ? error.message : String(error) }).catch(() => {})
  }
}
