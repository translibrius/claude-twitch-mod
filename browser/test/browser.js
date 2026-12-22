// Starts a throwaway Chromium with the real, unmodified extension and answers requests for the chat
// sites itself, so the content script runs on https://chatgpt.com without touching chatgpt.com.
// Talks DevTools protocol over a pipe; no puppeteer needed. BROWSER=<exe> picks another browser.
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

function findBrowser() {
  if (process.env.BROWSER) return process.env.BROWSER
  const pw = join(process.env.LOCALAPPDATA ?? '', 'ms-playwright')
  const own = existsSync(pw) ? readdirSync(pw).filter(d => /^chromium-\d+$/.test(d)).sort().reverse() : []
  const found = [
    ...own.map(d => join(pw, d, 'chrome-win64/chrome.exe')),
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/usr/bin/chromium', '/usr/bin/google-chrome',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].find(existsSync)
  if (!found) throw new Error('no Chromium, Chrome or Edge found; set BROWSER=<path>')
  return found
}

export async function launch() {
  const profile = mkdtempSync(join(tmpdir(), 'emote-test-'))
  const proc = spawn(findBrowser(), ['--headless=new', '--remote-debugging-pipe', '--enable-unsafe-extension-debugging',
    '--no-first-run', '--edge-skip-compat-layer-relaunch', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--no-default-browser-check', `--user-data-dir=${profile}`, 'about:blank'],
  { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] })
  const waiting = new Map()
  const listeners = new Set()
  let id = 0
  let buf = ''
  proc.stdio[4].setEncoding('utf8').on('data', chunk => {
    buf += chunk
    for (let i; (i = buf.indexOf('\0')) >= 0; buf = buf.slice(i + 1)) {
      const m = JSON.parse(buf.slice(0, i))
      if (m.id) {
        const { ok, fail, method } = waiting.get(m.id) ?? {}
        waiting.delete(m.id)
        m.error ? fail(new Error(`${method}: ${m.error.message}`)) : ok(m.result)
      } else for (const l of listeners) l(m)
    }
  })
  const send = (method, params = {}, sessionId) => new Promise((ok, fail) => {
    const n = ++id
    waiting.set(n, { ok, fail, method })
    // A stuck call should name itself instead of eating the whole run
    setTimeout(() => { if (waiting.has(n)) fail(new Error(`${method} got no answer in 15 s`)) }, 15_000).unref()
    proc.stdio[3].write(JSON.stringify({ id: n, method, params, sessionId }) + '\0')
  })
  const { id: extension } = await send('Extensions.loadUnpacked', { path: resolve(import.meta.dirname, '../ext') })

  // Hidden tabs don't paint, so shots go one at a time, each tab brought to the front first
  let shooting = Promise.resolve()
  const shot = (cdp, params) => shooting = shooting.then(async () => {
    await cdp('Page.bringToFront')
    return Buffer.from((await cdp('Page.captureScreenshot', { format: 'png', ...params })).data, 'base64')
  })

  /** serve: path -> { body, type?, headers? }; everything else gets a 404. null: the real network. */
  async function open(url, serve = {}) {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' })
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })
    const cdp = (method, params) => send(method, params, sessionId)
    const requests = []
    const errors = []
    listeners.add(m => {
      if (m.sessionId !== sessionId) return
      if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text)
      if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') errors.push(m.params.entry.text)
      if (m.method !== 'Fetch.requestPaused') return
      const { requestId, request } = m.params
      requests.push(request.url)
      const path = new URL(request.url).pathname
      const hit = path === '/favicon.ico' ? { type: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg"/>' } : serve[path]
      cdp('Fetch.fulfillRequest', {
        requestId, responseCode: hit ? 200 : 404,
        responseHeaders: Object.entries({ 'content-type': hit?.type ?? 'text/html; charset=utf-8', ...hit?.headers }).map(([name, value]) => ({ name, value })),
        body: Buffer.from(hit?.body ?? '').toString('base64'),
      })
    })
    const real = !serve || url.startsWith('chrome-extension:')
    await Promise.all([cdp('Runtime.enable'), cdp('Page.enable'), cdp('Log.enable'), ...real ? [] : [cdp('Fetch.enable', { patterns: [{ urlPattern: 'http*' }] })]])
    const evaluate = async (fn, ...args) => {
      const r = await cdp('Runtime.evaluate', { expression: `(${fn})(...${JSON.stringify(args)})`, awaitPromise: true, returnByValue: true, userGesture: true })
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
      return r.result.value
    }
    await cdp('Page.navigate', { url })
    for (let i = 0; i < 200 && !await evaluate(u => location.href.startsWith(u) && document.readyState === 'complete', url).catch(() => false); i++) await new Promise(r => setTimeout(r, 25))
    return { cdp, evaluate, shot: params => shot(cdp, params), requests, errors, close: () => send('Target.closeTarget', { targetId }) }
  }

  /** Runs a function in the extension's service worker. */
  async function background(fn, ...args) {
    const { targetInfos } = await send('Target.getTargets')
    const worker = targetInfos.find(t => t.type === 'service_worker' && t.url.includes(extension))
    const { sessionId } = await send('Target.attachToTarget', { targetId: worker.targetId, flatten: true })
    const r = await send('Runtime.evaluate', { expression: `(${fn})(...${JSON.stringify(args)})`, awaitPromise: true, returnByValue: true }, sessionId)
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
    return r.result.value
  }

  async function close() {
    const gone = new Promise(r => proc.once('exit', r))
    send('Browser.close').catch(() => {})
    await gone
    try { rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }) } catch {}
  }
  const tabs = async () => (await send('Target.getTargets')).targetInfos.filter(t => t.type === 'page')
  const closeTab = targetId => send('Target.closeTarget', { targetId })
  /** Loads the extension over itself, which it sees as an update. */
  const update = () => send('Extensions.loadUnpacked', { path: resolve(import.meta.dirname, '../ext') })
  return { open, close, extension, base: `chrome-extension://${extension}`, background, tabs, closeTab, update }
}
