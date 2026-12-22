// Fetches for the popup and the chat pages. Work happens here so that it survives the popup closing,
// and because a page's CSP can keep the page itself from loading emote pictures.
globalThis.importScripts?.('import.js') // Firefox has no service workers here: it runs `background.scripts`, with this file second

const PICTURES = 'pictures'
const MAX_BYTES = 8 << 20

// `custom` in storage: what fetchChannel and fetchEmote return, newest first. The first one to have a name wins
const sources = async () => (await chrome.storage.local.get({ custom: [] })).custom

// One change at a time, or two quick clicks would overwrite each other
let queue = Promise.resolve()
const change = edit => queue = queue.catch(() => {}).then(async () => {
  const before = await sources()
  const after = edit(before)
  await chrome.storage.local.set({ custom: after })
  const kept = new Set(after.flatMap(s => s.emotes.map(e => e[1])))
  const cache = await caches.open(PICTURES)
  const gone = new Set(before.flatMap(s => s.emotes.map(e => e[1])).filter(url => !kept.has(url)))
  await Promise.all([...gone].map(url => cache.delete(url)))
})

async function add(source) {
  await change(all => [source, ...all.filter(s => s.id !== source.id)])
  return source
}

async function refresh(id) {
  const old = (await sources()).find(s => s.id === id)
  if (old?.kind !== 'channel') throw new Error('That channel is not on the list any more.')
  const fresh = await fetchChannel(old.login)
  // A service that is down now keeps what it gave last time
  const hosts = { '7TV': 'cdn.7tv.app', BTTV: 'cdn.betterttv.net', FFZ: 'cdn.frankerfacez.com' }
  const down = fresh.missing.map(name => hosts[name])
  const names = new Set(fresh.emotes.map(e => e[0]))
  fresh.emotes.push(...old.emotes.filter(([name, url]) => !names.has(name) && down.includes(new URL(url).host)))
  await change(all => all.map(s => s.id === id ? fresh : s))
  return fresh
}

const fetching = new Map()
/** The picture as a data: URL, which every chat site's CSP lets in. */
function picture(url) {
  if (!isEmoteUrl(url)) throw new Error('not an emote picture')
  if (!fetching.has(url)) fetching.set(url, load(url).finally(() => fetching.delete(url)))
  return fetching.get(url)
}

async function load(url) {
  const cache = await caches.open(PICTURES)
  let r = await cache.match(url)
  if (!r) {
    r = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', signal: AbortSignal.timeout(20_000) })
    if (!r.ok || !/^image\/(webp|png|gif|avif)$/.test(r.headers.get('content-type') ?? '')) throw new Error(`no picture at ${url}`)
    const body = await r.blob()
    if (body.size > MAX_BYTES) throw new Error('picture too big')
    r = new Response(body, { headers: { 'content-type': body.type } })
    await cache.put(url, r.clone())
  }
  const bytes = new Uint8Array(await r.arrayBuffer())
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return `data:${r.headers.get('content-type')};base64,${btoa(binary)}`
}

const POPUP_ONLY = {
  channel: async m => add(await fetchChannel(m.text)),
  emote: async m => add(await fetchEmote(m.text)),
  refresh: m => refresh(m.id),
  remove: m => change(all => all.filter(s => s.id !== m.id)),
}

chrome.runtime.onMessage.addListener((m, sender, reply) => {
  const work = m.do === 'picture' ? async () => picture(m.url)
    : sender.url?.startsWith(chrome.runtime.getURL('')) ? POPUP_ONLY[m.do] : undefined
  if (!work) return
  Promise.resolve().then(() => work(m)).then(
    // The popup reads the emotes from storage; no need to send thousands along
    got => reply({ ok: got?.emotes ? { title: got.title, count: got.emotes.length, skipped: got.skipped, missing: got.missing } : got ?? true }),
    error => reply({ error: error.message }))
  return true // the reply comes later
})

// First install only: not on updates, and not when the browser itself updates
chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === 'install') chrome.tabs.create({ url: chrome.runtime.getURL('welcome.html') })
})
