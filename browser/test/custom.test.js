// Custom emotes end to end: popup, service worker, storage and open chat tabs, with recorded API answers
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { launch } from './browser.js'
import { SITES, setup } from './sites.js'

const RECORDED = JSON.parse(readFileSync(new URL('api/recorded.json', import.meta.url)))
const PICTURE = readFileSync(new URL('../ext/emotes/3.webp', import.meta.url)).toString('base64')
let browser
before(async () => {
  browser = await launch()
  await browser.open(`chrome-extension://${browser.extension}/popup.html`) // wakes the worker
  await browser.background((recorded, picture) => {
    globalThis.asked = []
    globalThis.recorded = recorded
    globalThis.fetch = async url => {
      asked.push(url)
      const { hostname, pathname } = new URL(url)
      if (globalThis.offline) throw new TypeError('Failed to fetch')
      if (hostname.startsWith('cdn.')) return new Response(Uint8Array.from(atob(picture), c => c.charCodeAt(0)), { headers: { 'content-type': 'image/webp' } })
      const answer = globalThis.recorded[pathname]
      return Response.json(answer ?? {}, { status: answer ? 200 : 404 })
    }
  }, RECORDED, PICTURE)
})
after(() => browser?.close())

const chat = async (host, html) => {
  const site = SITES[host]
  const tab = await browser.open(`https://${host}/chat`, { '/chat': { body: site.html, headers: { 'content-security-policy': site.csp } } })
  await tab.evaluate(setup)
  await tab.evaluate(text => {
    for (const line of text) document.getElementById('reply').appendChild(document.createElement('p')).textContent = line
  }, html)
  return tab
}
const popup = async (what, button) => {
  const tab = await browser.open(`chrome-extension://${browser.extension}/popup.html`)
  if (what) await submit(tab, what, button)
  return tab
}
const submit = (tab, what, button = 'channel') => tab.evaluate(async (what, button) => {
  document.getElementById('what').value = what
  document.getElementById(button).click()
  const said = document.getElementById('said')
  for (let i = 0; i < 100 && (said.hidden || said.textContent === 'One moment...'); i++) await new Promise(r => setTimeout(r, 20))
  return said.textContent
}, what, button)
const drawnIn = tab => tab.evaluate(async () => {
  await wait(150)
  return { drawn: drawn(), loaded: [...document.querySelectorAll('img.llm-emote')].every(i => i.naturalWidth > 0), custom: [...document.querySelectorAll('img.llm-emote')].filter(i => i.src.startsWith('data:image/webp;base64,')).map(i => i.alt), text: seen() }
})

test('add, draw in open tabs under each CSP, cache, refresh and remove', async () => {
  const LINES = ['so peepoClap works KEKW yes', 'Okay so danse is a word, and Okay', 'nothing here']
  const tabs = await Promise.all(Object.keys(SITES).map(host => chat(host, LINES)))
  for (const tab of tabs) assert.deepEqual((await drawnIn(tab)).drawn, ['peepoClap', 'KEKW'])

  const p = await popup()
  const said = await submit(p, 'xQc')
  assert.match(said, /^Added 6 emotes from xQc\. Left out 1 .*Copy the prompt after this/)
  for (const tab of tabs) {
    // peepoClap is bundled too: the channel's own wins
    assert.deepEqual(await drawnIn(tab), { drawn: ['peepoClap', 'KEKW', 'Okay'], loaded: true, custom: ['peepoClap', 'Okay'], text: LINES.join('') })
    assert.deepEqual(tab.errors, [])
    assert.ok(tab.requests.every(u => /^https:\/\/(chatgpt\.com|claude\.ai|gemini\.google\.com)\//.test(u)), 'the page itself asked a CDN')
  }
  const pictures = () => browser.background(() => asked.filter(u => u.includes('cdn.')))
  assert.equal((await pictures()).length, 2, 'only the two that are drawn, once for all three tabs')
  await p.evaluate(() => new Promise(r => setTimeout(r, 50)))
  mkdirSync('shots', { recursive: true })
  writeFileSync('shots/popup-custom.png', await p.shot({ clip: { x: 0, y: 0, width: 310, height: 330, scale: 2 } }))

  // A new tab gets them from the cache, offline too
  await browser.background(() => { globalThis.offline = true })
  const later = await chat('gemini.google.com', ['a peepoClap b'])
  assert.deepEqual((await drawnIn(later)).custom, ['peepoClap'])
  assert.match(await submit(p, 'forsen'), /offline/)
  await browser.background(() => { globalThis.offline = false })

  // Refresh: an emote gone from the channel goes; what a dead service gave stays
  const refresh = () => p.evaluate(async () => {
    document.querySelector('li button[title=Refresh]').click()
    await new Promise(r => setTimeout(r, 300))
    return document.getElementById('said').textContent
  })
  await browser.background(() => {
    const { emotes } = recorded['/v3/users/twitch/71092938'].emote_set
    emotes.splice(emotes.findIndex(e => e.name === 'Okay'), 1)
  })
  assert.match(await refresh(), /xQc now has 5 emotes/)
  assert.deepEqual((await drawnIn(tabs[0])).drawn, ['peepoClap', 'KEKW'])
  await browser.background(() => { globalThis.saved = recorded['/v3/users/twitch/71092938']; Object.defineProperty(recorded, '/v3/users/twitch/71092938', { get() { throw new TypeError('down') }, configurable: true }) })
  assert.match(await refresh(), /xQc now has 5 emotes\. .*7TV did not answer/)
  await browser.background(() => { delete recorded['/v3/users/twitch/71092938']; recorded['/v3/users/twitch/71092938'] = saved })

  await p.evaluate(() => document.querySelector('li button[title=Remove]').click())
  assert.deepEqual((await drawnIn(tabs[1])).custom, [])
  assert.deepEqual((await drawnIn(tabs[1])).drawn, ['peepoClap', 'KEKW'])
  assert.equal(await browser.background(async () => (await (await caches.open('pictures')).keys()).length), 0)
  assert.equal(await p.evaluate(() => document.querySelectorAll('li').length), 0)
  assert.deepEqual(p.errors, [])
})

test('hostile names stay text in the popup and the page, and only emote CDNs are fetched', async () => {
  const id = '01F61B1440000991F7SWQNMVX7'
  await browser.background(id => {
    recorded['/v1/room/evil'] = { room: { twitch_id: 9, display_name: '<img src=x onerror=alert(1)>' }, sets: {} }
    recorded['/v3/users/twitch/9'] = { emote_set: { emotes: [{ id, name: '<img/src=x/onerror=alert(1)>B' }] } }
  }, id)
  const tab = await chat('claude.ai', ['look <img/src=x/onerror=alert(1)>B', 'end'])
  const p = await popup('evil')
  const list = await p.evaluate(() => ({ html: document.querySelectorAll('li img, #said img').length, text: document.querySelector('li span').textContent }))
  assert.deepEqual(list, { html: 0, text: '<img src=x onerror=alert(1)>' })
  const imgs = await tab.evaluate(async () => { await wait(150); return [...document.querySelectorAll('#reply img')].map(i => [i.alt, i.hasAttribute('onerror')]) })
  assert.deepEqual(imgs, [['<img/src=x/onerror=alert(1)>B', false]])
  const refused = await p.evaluate(() => chrome.runtime.sendMessage({ do: 'picture', url: 'https://evil.example/emote/a.webp' }))
  assert.deepEqual(refused, { error: 'not an emote picture' })
  assert.deepEqual([...tab.errors, ...p.errors], [])
})
