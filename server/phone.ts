// Access from a phone in the same home network. Off until the user turns it on, and off again after a restart
// unless the user asked to open it at every start.
// A phone gets in with a one-time code from the screen of this computer and then keeps a cookie.
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type RequestListener, type Server } from 'node:http'
import { networkInterfaces } from 'node:os'
import { createSocket } from 'node:dgram'
import { join } from 'node:path'
import type { NextFunction, Request, Response } from 'express'
import type { PhoneAccess } from '../shared/types.ts'
import { paths } from './paths.ts'

const FIRST_PORT = 4780
const COOKIE = 'splyka'
const CODE_LIFE = 10 * 60_000
const LONGEST = 60 * 24 * 3600_000
/** Wrong codes before the access turns itself off. */
const TRIES = 15
/** Letters and digits that are not mixed up when read from a screen. */
const LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789'

const file = join(paths.data, 'phones.json')
/** Hashes of the cookies, so that the file alone lets nobody in. */
let phones: Record<string, number> = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}
const save = () => writeFileSync(file, JSON.stringify(phones))
const hash = (value: string) => createHash('sha256').update(value).digest('hex')

let server: Server | null = null
let port = 0
let code = { value: '', until: 0 }
let wrong = 0
let seen = 0
let main = '' // The address through which this computer reaches the network.

const newCode = () => (code = { value: Array.from({ length: 8 }, () => LETTERS[randomInt(LETTERS.length)]).join(''), until: Date.now() + CODE_LIFE })
const isPrivate = (ip: string) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)/.test(ip)
const plain = (ip = '') => ip.replace(/^::ffff:/, '')

function addresses() {
  const all = Object.entries(networkInterfaces()).flatMap(([name, list]) =>
    (list ?? []).filter(a => a.family === 'IPv4' && !a.internal && isPrivate(a.address) && !/vEthernet|VirtualBox|VMware|WSL|Hyper-V/i.test(name)).map(a => ({ name, address: a.address })))
  return all.sort((a, b) => Number(b.address === main) - Number(a.address === main))
}

/** No packet is sent: the system only says which address it would use. */
const findMain = () => new Promise<void>(done => {
  const socket = createSocket('udp4')
  socket.on('error', () => (socket.close(), done()))
  socket.connect(53, '192.0.2.1', () => {
    main = socket.address().address
    socket.close()
    done()
  })
})

export const isPhoneOn = () => server !== null
/** A phone worked with the editor a moment ago. */
export const isPhoneHere = () => server !== null && Date.now() - seen < 5 * 60_000

const always = join(paths.data, 'phone-always')
export const opensAtStart = () => existsSync(always)
export const keepPhone = (on: boolean) => (on ? writeFileSync(always, '') : rmSync(always, { force: true }))

export async function phoneAccess(): Promise<PhoneAccess> {
  if (server) {
    await findMain()
    if (Date.now() > code.until) newCode()
  }
  return { on: server !== null, port, code: server ? code.value : '', addresses: server ? addresses() : [], always: opensAtStart(), phones: Object.keys(phones).length, seen: Date.now() - seen < 60_000 }
}

export async function startPhone(app: RequestListener) {
  if (server) return
  for (let p = FIRST_PORT; p < FIRST_PORT + 10 && !server; p++) {
    const next = createServer(app)
    // Large videos take minutes to arrive.
    next.requestTimeout = 0
    server = await new Promise<Server | null>(done => next.once('error', () => done(null)).listen(p, '0.0.0.0', () => done(next)))
    port = p
  }
  if (!server) throw Object.assign(new Error('Не нашлось свободного порта для телефона.'), { status: 409 })
  wrong = 0
  newCode()
}

export function stopPhone() {
  server?.close()
  server?.closeAllConnections()
  server = null
}
export function forgetPhones() {
  phones = {}
  save()
}

const known = (req: Request) => {
  const value = new RegExp(`(?:^|; )${COOKIE}=([\\w-]{20,})`).exec(req.headers.cookie ?? '')?.[1]
  const since = value && phones[hash(value)]
  return !!since && Date.now() - since < LONGEST
}

function pair(req: Request, res: Response) {
  const given = Buffer.from(hash(String(req.body?.code ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')))
  const right = Date.now() < code.until && timingSafeEqual(given, Buffer.from(hash(code.value)))
  if (!right) {
    if (++wrong >= TRIES) stopPhone()
    return void res.status(403).json({ error: 'Код не подошёл. Посмотрите новый на экране компьютера.' })
  }
  newCode()
  const value = randomBytes(24).toString('base64url')
  phones[hash(value)] = Date.now()
  save()
  res.setHeader('set-cookie', `${COOKIE}=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${LONGEST / 1000}`)
  res.json({ ok: true })
}

/** What a phone may not do: open windows on this computer, delete for good, change the access itself. */
const FORBIDDEN = /^\/api\/(pick|reveal|quit|window|phone|storage|shortcut)(\/|$)/i

/** True for requests that came through the port of the phone access. */
export const isPhone = (req: Request) => server !== null && req.socket.localPort === port

export function guardPhone(req: Request, res: Response, next: NextFunction, readJson: (req: Request, res: Response, next: NextFunction) => void) {
  // The address has to be ours: another site cannot get here through its own name.
  if (req.headers.host !== `${plain(req.socket.localAddress)}:${port}` || !isPrivate(plain(req.socket.remoteAddress))) return void res.status(403).end()
  const reading = req.method === 'GET' || req.method === 'HEAD'
  if (!reading && req.headers['x-skleyka'] !== '1') return void res.status(403).end()
  res.setHeader('referrer-policy', 'no-referrer')
  if (req.path === '/pair') {
    if (req.method === 'POST') return readJson(req, res, () => pair(req, res))
    return void res.type('html').send(page(!/^\s*(ru|uk|be)\b/i.test(req.headers['accept-language'] ?? 'ru')))
  }
  // The Home Screen of a phone asks for the picture without the cookie.
  if (reading && req.path === '/icon.png') return next()
  if (!known(req)) return void (reading && req.path === '/' ? res.redirect('/pair') : res.status(401).json({ error: 'Телефон не подключён. Откройте Splyka на компьютере и отсканируйте код.' }))
  if (FORBIDDEN.test(req.path)) return void res.status(403).json({ error: 'Это можно сделать только на компьютере.' })
  seen = Date.now()
  next()
}

const page = (english: boolean) => `<!doctype html><html lang="${english ? 'en' : 'ru'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><title>Splyka</title><link rel="apple-touch-icon" href="/icon.png">
<style>:root{color-scheme:dark}*{box-sizing:border-box;margin:0}body{min-height:100dvh;display:grid;place-content:center;gap:16px;padding:28px;background:#0f1011;color:#f0eee9;font:17px/1.45 system-ui,sans-serif;text-align:center}
h1{font-size:30px}p{color:#a2a5a7;max-width:32ch;margin:auto}input{width:100%;padding:15px;border:0;border-radius:12px;background:#26282b;color:inherit;font:600 24px/1 ui-monospace,monospace;letter-spacing:.16em;text-align:center}
button{width:100%;padding:16px;border:0;border-radius:12px;background:#f5b83d;color:#201703;font:700 18px/1 system-ui}button:disabled{opacity:.5}#e{color:#ff8d74;min-height:1.5em}:focus-visible{outline:3px solid #f5b83d;outline-offset:3px}</style></head>
<body><h1>Splyka</h1><p>${english ? 'Connect the phone to the editor on the computer.' : 'Подключите телефон к редактору на компьютере.'}</p><form><label><p style="margin-bottom:8px">${english ? 'Code from the computer screen' : 'Код с экрана компьютера'}</p><input name="code" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" maxlength="9" required></label><p id="e" role="alert"></p><button>${english ? 'Connect' : 'Подключить'}</button></form>
<script>const f=document.forms[0],e=document.getElementById('e');f.code.value=location.hash.slice(1);history.replaceState(null,'','/pair')
f.onsubmit=async v=>{v.preventDefault();const b=f.querySelector('button');b.disabled=true;e.textContent='';try{const r=await fetch('/pair',{method:'POST',headers:{'x-skleyka':'1','content-type':'application/json'},body:JSON.stringify({code:f.code.value})});if(r.ok)return location.replace('/');e.textContent=${english ? "'Wrong code. See the new one on the computer screen.'" : '(await r.json()).error'}}catch{e.textContent='${english ? 'The computer does not answer.' : 'Компьютер не отвечает.'}'}b.disabled=false}</script></body></html>`
