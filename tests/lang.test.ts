import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { ENGLISH } from '../src/english.ts'

const root = join(import.meta.dirname, '..')
const files = (dir: string) => (readdirSync(join(root, dir), { recursive: true }) as string[]).filter(f => /\.tsx?$/.test(f)).map(f => join(dir, f))
const text = (raw: string) => raw.replace(/\\(.)/g, '$1')
const holes = (s: string) => [...s.matchAll(/\{\d\}/g)].map(m => m[0]).toSorted().join()

test('every text of the interface has an English one', () => {
  const missing = files('src').filter(f => !f.endsWith('english.ts')).flatMap(f =>
    [...readFileSync(join(root, f), 'utf8').matchAll(/\btr\('((?:[^'\\]|\\.)*)'/g)].map(m => text(m[1])).filter(k => !(k in ENGLISH)).map(k => `${f}: ${k}`))
  assert.deepEqual(missing, [])
})

test('no text of the interface is left without tr()', () => {
  // The other language in its own name, names of tracks (translated when shown), the state of a stopped job, names of sticker files.
  const known = /'Русский'|name: \{ video: 'Видео'|name: 'Субтитры'|!== 'Остановлено'|Стикер\|Sticker/
  const bare = files('src').filter(f => !/(english|fonts)\.ts$/.test(f)).flatMap(f => {
    const code = readFileSync(join(root, f), 'utf8').replace(/\btr\('(?:[^'\\]|\\.)*'/g, '').replace(/\/\*[\s\S]*?\*\/|(?<!:)\/\/.*$/gm, '')
    return code.split('\n').filter(l => /[А-Яа-яЁё]/.test(l) && !known.test(l)).map(l => `${f}: ${l.trim().slice(0, 120)}`)
  })
  assert.deepEqual(bare, [])
})

test('every message of the server has an English one', () => {
  const missing = files('server').flatMap(f => [...readFileSync(join(root, f), 'utf8').matchAll(/(?:error: |Error\(|stage: |stage = |name: |failed: |: |, |\? )'([А-ЯЁ](?:[^'\\]|\\.)*)'/g)]
    // say() and the page for connecting a phone carry both languages themselves.
    .filter(m => !/say\($/.test(m.input.slice(0, m.index + 1)) && !/english \? '[^']*'\s*$/.test(m.input.slice(Math.max(0, m.index - 90), m.index)))
    .map(m => text(m[1])).filter(k => !(k in ENGLISH)).map(k => `${f}: ${k}`))
  assert.deepEqual(missing, [])
})

test('the values stay in the translation', () => {
  for (const [ru, en] of Object.entries(ENGLISH)) {
    assert.equal(holes(en), holes(ru), ru)
    assert.doesNotMatch(en, /[А-Яа-яЁё]/, ru)
    assert.ok(en.trim(), ru)
  }
})
