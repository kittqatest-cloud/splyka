// The installed program: starts the server in this process and shows the editor in a window of its own.
// Closing that window ends the program. `--quit` ends a running one, the installer uses it before an update.
import { spawn, type ChildProcess } from 'node:child_process'
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { findBrowser } from './browser.ts'

const home = process.env.SPLYKA_HOME ?? join(process.env.LOCALAPPDATA ?? homedir(), 'Splyka')
const FIRST = 4790
const PORTS = Array.from({ length: 20 }, (_, i) => FIRST + i)

/** The port of a Splyka that already runs with the same data. */
async function running() {
  for (const port of PORTS) {
    const status = await fetch(`http://127.0.0.1:${port}/api/status`, { signal: AbortSignal.timeout(1500) }).then(r => r.json(), () => null) as { home?: string } | null
    if (status?.home === home) return port
  }
}
const isFree = (port: number) => new Promise<boolean>(done => {
  const probe = createServer().once('error', () => done(false)).listen(port, '127.0.0.1', () => probe.close(() => done(true)))
})

/** Chrome or Edge without the address bar. The export needs one of them. */
function openWindow(port: number): ChildProcess | null {
  const url = `http://localhost:${port}/`
  const browser = findBrowser()
  if (!browser) {
    spawn('explorer.exe', [url], { stdio: 'ignore' })
    return null
  }
  // A profile of its own: the browser process then lives exactly as long as this window.
  return spawn(browser, [`--app=${url}`, `--user-data-dir=${join(home, 'window')}`, '--no-first-run', '--no-default-browser-check', '--window-size=1440,900'], { stdio: 'ignore' })
}

/** Node on Windows may crash when it exits right after a request, so the sockets get a moment to close. */
const leave = async () => {
  await new Promise(r => setTimeout(r, 300))
  process.exit(0)
}

const port = await running()
if (process.argv.includes('--quit')) {
  if (port) {
    await fetch(`http://127.0.0.1:${port}/api/quit`, { method: 'POST', headers: { 'x-skleyka': '1' } }).catch(() => {})
    // The files are free when the port is.
    for (let i = 0; i < 50 && !(await isFree(port)); i++) await new Promise(r => setTimeout(r, 200))
  }
  await leave()
}
if (port) {
  await fetch(`http://127.0.0.1:${port}/api/window`, { method: 'POST', headers: { 'x-skleyka': '1' } }).catch(() => {})
  await leave()
}

process.title = 'Splyka'
mkdirSync(home, { recursive: true })
const log = join(home, 'splyka.log')
writeFileSync(log, '')
for (const kind of ['log', 'error', 'warn'] as const) {
  const print = console[kind]
  console[kind] = (...args: unknown[]) => {
    print(...args)
    appendFileSync(log, args.map(a => (a instanceof Error ? a.stack : String(a))).join(' ') + '\n')
  }
}

let chosen = 0
for (const p of PORTS) if (!chosen && (await isFree(p))) chosen = p
Object.assign(process.env, { PORT: String(chosen), SPLYKA_HOME: home })
process.env.SKLEYKA_DATA ??= join(home, 'data')
process.env.SPLYKA_TOOLS ??= join(home, 'tools')
process.env.SPLYKA_EXPORTS ??= join(homedir(), 'Videos', 'Splyka')
const { program } = await import('./index.ts')
const { isPhoneHere, isPhoneOn, opensAtStart } = await import('./phone.ts')
const { say } = await import('./say.ts')

let window: ChildProcess | null = null
program.window = () => {
  window = openWindow(chosen)
  const opened = window
  opened?.on('exit', () => {
    // A second start may have opened a new window of the same browser process.
    if (window !== opened) return
    if (!isPhoneOn() || (opensAtStart() && !isPhoneHere())) process.exit(0)
    console.log(say('\n  Редактор закрыт, но доступ с телефона включён, поэтому Splyka продолжает работать.\n  Чтобы закончить, закройте это окно.\n', '\n  The editor is closed, but the access from a phone is on, so Splyka keeps working.\n  To stop it, close this window.\n'))
  })
}
program.quit = () => {
  window?.kill()
  process.exit(0)
}
if (!process.argv.includes('--no-window')) {
  program.window()
  console.log(say('\n  Splyka открыта в отдельном окне.\n  Это окно можно свернуть. Когда вы закроете редактор, оно закроется само.\n', '\n  Splyka is open in a window of its own.\n  You can minimise this one. It closes by itself when you close the editor.\n'))
}
