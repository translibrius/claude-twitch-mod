// browser.js for Firefox: a throwaway headless profile, the same extension folder, WebDriver BiDi over
// Node's WebSocket. FIREFOX=<exe> picks another one.
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

export const firefox = process.env.FIREFOX ?? ['C:/Program Files/Mozilla Firefox/firefox.exe', '/usr/bin/firefox', '/Applications/Firefox.app/Contents/MacOS/firefox'].find(existsSync)
const EXT = resolve(import.meta.dirname, '../ext')
const UUID = '6d1f9f3c-5a0e-4c57-9f0b-0a3b2c1d4e5f' // moz-extension:// host; random per profile unless set

export async function launchFirefox() {
  const profile = mkdtempSync(join(tmpdir(), 'emote-ff-'))
  const { id } = JSON.parse(readFileSync(join(EXT, 'manifest.json'))).browser_specific_settings.gecko
  writeFileSync(join(profile, 'user.js'), `user_pref("extensions.webextensions.uuids", ${JSON.stringify(JSON.stringify({ [id]: UUID }))});\n`)
  const proc = spawn(firefox, ['--headless', '--no-remote', '--remote-debugging-port=0', '--profile', profile], {
    stdio: ['ignore', 'ignore', 'pipe'],
    env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: '1' }, // or it won't go near extension pages
  })
  const address = await new Promise((ok, fail) => {
    let said = ''
    proc.stderr.setEncoding('utf8').on('data', d => { said += d; const m = /WebDriver BiDi listening on (ws:\S+)/.exec(said); if (m) ok(m[1]) })
    setTimeout(() => fail(new Error(`Firefox did not start: ${said}`)), 20_000).unref()
  })
  const ws = new WebSocket(`${address}/session`)
  await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = fail })
  const waiting = new Map()
  const listeners = new Set()
  let n = 0
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data)
    if (m.type === 'event') return listeners.forEach(l => l(m))
    const { ok, fail, method } = waiting.get(m.id) ?? {}
    waiting.delete(m.id)
    m.type === 'error' ? fail?.(new Error(`${method}: ${m.error} ${m.message}`)) : ok?.(m.result)
  }
  const send = (method, params = {}) => new Promise((ok, fail) => {
    const id = ++n
    waiting.set(id, { ok, fail, method })
    setTimeout(() => { if (waiting.has(id)) fail(new Error(`${method} got no answer in 15 s`)) }, 15_000).unref()
    ws.send(JSON.stringify({ id, method, params }))
  })
  await send('session.new', { capabilities: {} })
  await send('session.subscribe', { events: ['network.beforeRequestSent', 'log.entryAdded'] })
  await send('webExtension.install', { extensionData: { type: 'path', path: EXT } })

  async function open(url, serve = {}) {
    const { context } = await send('browsingContext.create', { type: 'tab' })
    const requests = []
    const errors = []
    listeners.add(({ method, params: p }) => {
      if (method === 'log.entryAdded' && p.source.context === context && p.level === 'error') errors.push(p.text)
      if (method !== 'network.beforeRequestSent' || p.context !== context || !p.isBlocked) return
      requests.push(p.request.url)
      const hit = serve[new URL(p.request.url).pathname]
      send('network.provideResponse', {
        request: p.request.request, statusCode: hit ? 200 : 404, reasonPhrase: 'x',
        headers: Object.entries({ 'content-type': hit?.type ?? 'text/html; charset=utf-8', ...hit?.headers }).map(([name, value]) => ({ name, value: { type: 'string', value } })),
        body: { type: 'base64', value: Buffer.from(hit?.body ?? '').toString('base64') },
      }).catch(() => {})
    })
    if (url.startsWith('http')) await send('network.addIntercept', { phases: ['beforeRequestSent'], contexts: [context] })
    await send('browsingContext.navigate', { context, url, wait: 'complete' })
    const evaluate = async (fn, ...args) => {
      const r = await send('script.evaluate', {
        expression: `(async () => JSON.stringify(await (${fn})(...${JSON.stringify(args)})))()`,
        target: { context }, awaitPromise: true, userActivation: true,
      })
      if (r.type === 'exception') throw new Error(r.exceptionDetails.text)
      return r.result.value === undefined ? undefined : JSON.parse(r.result.value)
    }
    const shot = async () => Buffer.from((await send('browsingContext.captureScreenshot', { context })).data, 'base64')
    return { evaluate, requests, errors, shot, front: () => send('browsingContext.activate', { context }), close: () => send('browsingContext.close', { context }) }
  }

  async function close() {
    const gone = new Promise(r => proc.once('exit', r))
    send('browser.close').catch(() => {})
    await Promise.race([gone, new Promise(r => setTimeout(r, 5000).unref())])
    proc.kill()
    try { rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) } catch {}
  }
  const tabs = async () => (await send('browsingContext.getTree', { maxDepth: 0 })).contexts.map(c => c.url)
  return { open, close, tabs, base: `moz-extension://${UUID}` }
}
