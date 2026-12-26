import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'

const root = mkdtempSync(join(tmpdir(), 'skleyka-'))
process.env.SKLEYKA_DATA = join(root, 'data')
const { paths } = await import('../server/paths.ts')
const { importMedia, importPath, listMedia, mediaDir } = await import('../server/media.ts')
const { deleteUnused, storageReport } = await import('../server/storage.ts')
after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10 }))

const make = (name: string, colour: string) => {
  const file = join(root, name)
  execFileSync(paths.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', `color=${colour}:s=320x180:d=1`, '-pix_fmt', 'yuv420p', file])
  return file
}
const settled = async () => {
  while (listMedia().some(m => m.status === 'processing')) await new Promise(r => setTimeout(r, 50))
}

test('a file from the same drive is linked, takes no space and survives deletion', async () => {
  const source = make('red.mp4', 'red')
  const bytes = readFileSync(source)
  const added = await importPath(source)
  await settled()
  assert.equal(added.copied, 0)
  assert.equal(added.media.linked, true)
  assert.equal((await storageReport()).items.find(i => i.id === added.media.id)?.linked, true)
  await deleteUnused([added.media.id])
  assert.equal(existsSync(mediaDir(added.media.id)), false)
  assert.deepEqual(readFileSync(source), bytes)
})

test('the same file is not stored twice', async () => {
  const source = make('green.mp4', 'green')
  const first = await importMedia('green.mp4', createReadStream(source))
  await settled()
  const second = await importMedia('other name.mp4', createReadStream(source))
  assert.equal(first.copied, statSync(source).size)
  assert.equal(second.existed, true)
  assert.equal(second.copied, 0)
  assert.equal(second.media.id, first.media.id)
})

test('a file used in a project is never deleted', async () => {
  const { media } = await importMedia('blue.mp4', createReadStream(make('blue.mp4', 'blue')))
  await settled()
  mkdirSync(paths.projects, { recursive: true })
  const clip = { id: 'c', type: 'media', kind: 'video', mediaId: media.id, start: 0, duration: 1, offset: 0, speed: 1 }
  writeFileSync(join(paths.projects, 'p1.json'), JSON.stringify({ id: 'p1', name: 'Test', updated: 1, tracks: [{ id: 't', kind: 'video', clips: [clip] }] }))
  await deleteUnused([media.id, '../../outside'])
  assert.equal(existsSync(mediaDir(media.id)), true)
})
