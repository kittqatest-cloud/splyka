import type { Media, MediaClip, Project } from './types.ts'

/** What a new video usually needs, in this order. */
export const STEPS = ['add', 'trim', 'text', 'music', 'export'] as const
export type Step = (typeof STEPS)[number]

/** A clip that shows less than its whole file has been cut already. A photo has nothing to cut. */
const isCut = (clip: MediaClip, all: MediaClip[], media: Media[]) => {
  const file = media.find(m => m.id === clip.mediaId)
  return clip.kind === 'image' || clip.offset > 0.05 || !!clip.curve || clip.duration * clip.speed < (file?.duration ?? Infinity) - 0.15 || all.some(c => c !== clip && c.mediaId === clip.mediaId)
}

/** The first step that is neither done nor skipped. Everything is read from the project, so undo brings a step back. */
export function nextStep(project: Pick<Project, 'tracks'>, media: Media[], skipped: readonly Step[] = []): Step | null {
  const clips = project.tracks.filter(t => t.kind === 'video').flatMap(t => t.clips.filter((c): c is MediaClip => c.type === 'media'))
  if (!clips.length) return 'add'
  const done: Partial<Record<Step, boolean>> = {
    add: true,
    trim: clips.some(c => c.kind !== 'image' && isCut(c, clips, media)) || clips.every(c => c.kind === 'image'),
    text: project.tracks.some(t => t.kind === 'text' && t.clips.length),
    music: project.tracks.some(t => t.kind === 'audio' && t.clips.length),
  }
  return STEPS.find(s => !done[s] && !skipped.includes(s)) ?? null
}
