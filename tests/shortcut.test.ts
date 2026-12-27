import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

const home = mkdtempSync(join(tmpdir(), 'splyka-'))
process.env.SKLEYKA_DATA = join(home, 'data')
const { makeShortcut, target } = await import('../server/shortcut.ts')

test('the shortcut opens the program that made it', () => {
  assert.match(target(false).path, /start\.cmd$/)
  assert.equal(target(true).path, process.execPath)
  assert.match(target(true).args, /launch\.ts$/)
})

test('a shortcut works in folders with Russian names', { skip: process.platform !== 'win32' }, async () => {
  const folder = join(home, 'Папка Юзера'), desktop = join(home, 'Рабочий стол')
  for (const dir of [folder, desktop]) mkdirSync(dir)
  const path = join(folder, 'start.cmd'), icon = join(folder, 'splyka.ico')
  for (const file of [path, icon]) writeFileSync(file, '')
  // A second one replaces the first.
  for (const args of ['', '--use-system-ca app\\server\\launch.ts']) await makeShortcut({ path, args, folder, icon }, Promise.resolve(desktop))
  const read = `[Console]::OutputEncoding = [Text.Encoding]::UTF8; $l = (New-Object -ComObject Shell.Application).Namespace($env:DIR).ParseName('Splyka Editor.lnk').GetLink; $l.Path; $l.Arguments; $l.WorkingDirectory; $l.ShowCommand`
  const lines = execFileSync('powershell.exe', ['-NoProfile', '-EncodedCommand', Buffer.from(read, 'utf16le').toString('base64')], { env: { ...process.env, DIR: desktop }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
  assert.deepEqual(lines.replace(/^\ufeff/, '').trim().split(/\r?\n/), [path, '--use-system-ca app\\server\\launch.ts', folder, '7'])
  rmSync(home, { recursive: true, force: true })
})
