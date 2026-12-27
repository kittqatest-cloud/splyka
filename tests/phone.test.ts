import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { request } from 'node:http'
import { networkInterfaces, tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'

process.env.SKLEYKA_DATA = mkdtempSync(join(tmpdir(), 'splyka-'))
const { default: express } = await import('express')
const { forgetPhones, guardPhone, isPhone, phoneAccess, startPhone, stopPhone } = await import('../server/phone.ts')

const app = express()
app.enable('case sensitive routing')
const json = express.json()
app.use((req, res, next) => (isPhone(req) ? guardPhone(req, res, next, json) : next()))
app.all('/{*any}', (_req, res) => void res.json({ inside: true }))
after(() => stopPhone())

const lan = Object.values(networkInterfaces()).flat().find(a => a?.family === 'IPv4' && !a.internal && /^(10|192\.168|172)\./.test(a.address))?.address
const ask = (path: string, o: { method?: string; host?: string; cookie?: string; header?: boolean; body?: object } = {}) => new Promise<{ status: number; cookie?: string }>((done, fail) => {
  const headers: Record<string, string> = { 'content-type': 'application/json', ...(o.host ? { host: o.host } : {}), ...(o.cookie ? { cookie: o.cookie } : {}), ...(o.header === false ? {} : { 'x-skleyka': '1' }) }
  const req = request({ host: lan, port, path, method: o.method ?? 'GET', headers }, res => {
    res.resume()
    res.on('end', () => done({ status: res.statusCode!, cookie: res.headers['set-cookie']?.[0].split(';')[0] }))
  }).on('error', fail)
  req.end(o.body && JSON.stringify(o.body))
})
let port = 0

test('a phone gets in only with the code, and never to what belongs to the computer', { skip: !lan && 'no home network' }, async () => {
  await startPhone(app)
  const access = await phoneAccess()
  port = access.port
  assert.equal((await ask('/')).status, 302)
  assert.equal((await ask('/api/projects')).status, 401)
  assert.equal((await ask('/pair', { host: 'evil.example' })).status, 403)
  assert.equal((await ask('/pair', { method: 'POST', body: { code: 'aaaaaaaa' } })).status, 403)
  assert.equal((await ask('/pair', { method: 'POST', body: { code: access.code }, header: false })).status, 403, 'another site cannot send the code')

  const { status, cookie } = await ask('/pair', { method: 'POST', body: { code: access.code } })
  assert.equal(status, 200)
  assert.equal((await ask('/pair', { method: 'POST', body: { code: access.code } })).status, 403, 'a code works once')
  assert.equal((await ask('/api/projects', { cookie })).status, 200)
  assert.equal((await ask('/api/projects/x', { cookie, method: 'DELETE', header: false })).status, 403)
  for (const path of ['/api/pick', '/api/reveal', '/api/quit', '/API/Quit', '/api/quit/', '/api/storage/delete', '/api/phone']) assert.equal((await ask(path, { cookie, method: 'POST' })).status, 403, path)

  forgetPhones()
  assert.equal((await ask('/api/projects', { cookie })).status, 401)
})

test('many wrong codes turn the access off', { skip: !lan && 'no home network' }, async () => {
  stopPhone()
  await startPhone(app)
  port = (await phoneAccess()).port
  for (let i = 0; i < 20; i++) await ask('/pair', { method: 'POST', body: { code: 'bbbbbbbb' } }).catch(() => {})
  assert.equal((await phoneAccess()).on, false)
})
