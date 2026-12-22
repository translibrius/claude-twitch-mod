// node test/live-import.js [--firefox] [channel...]: imports real channels through the popup, from the real APIs, and
// draws one emote of each service on an imitated Gemini page. Checks CORS, permissions and redirects.
import { launch } from './browser.js'
import { launchFirefox } from './firefox.js'
import { SITES, setup } from './sites.js'

const channels = process.argv.slice(2).filter(a => a !== '--firefox')
const browser = await (process.argv.includes('--firefox') ? launchFirefox : launch)()
const p = await browser.open(`${browser.base}/popup.html`)
const site = SITES['gemini.google.com']
const tab = await browser.open('https://gemini.google.com/chat', { '/chat': { body: site.html, headers: { 'content-security-policy': site.csp } } })
await tab.evaluate(setup)
const add = (what, button) => p.evaluate(async (what, button) => {
  document.getElementById('what').value = what
  const start = performance.now()
  document.getElementById(button).click()
  const said = document.getElementById('said')
  while (said.hidden || said.textContent === 'One moment...') await new Promise(r => setTimeout(r, 10))
  return `${Math.round(performance.now() - start)} ms: ${said.textContent}`
}, what, button)
for (const channel of channels.length ? channels : ['xqc', 'forsen', 'nymn']) console.log(channel, await add(channel, 'channel'))
for (const one of ['peepoGiggles', 'https://7tv.app/emotes/01F6NTA4X80007X1R6PNS21T6E', 'zzNoSuchEmoteZz']) console.log(one, await add(one, 'emote'))
console.log('no such channel', await add('zzznosuchchannelzz9', 'channel'))
const picks = await p.evaluate(async () => {
  const { custom } = await chrome.storage.local.get('custom')
  const all = custom.flatMap(s => s.emotes)
  return ['cdn.7tv.app', 'cdn.betterttv.net', 'cdn.frankerfacez.com'].flatMap(h => all.filter(e => e[1].includes(h) && !readsAsWord(e[0])).slice(0, 3))
})
const start = performance.now()
const got = await tab.evaluate(async names => {
  document.getElementById('reply').appendChild(document.createElement('p')).textContent = `x ${names.join(' ')} y`
  for (let i = 0; i < 300; i++) {
    await wait(50)
    const imgs = [...document.querySelectorAll('img.llm-emote')]
    if (imgs.length && imgs.every(i => i.naturalWidth)) break
  }
  return [...document.querySelectorAll('img.llm-emote')].map(i => `${i.alt} ${i.naturalWidth}x${i.naturalHeight}`)
}, picks.map(e => e[0]))
console.log(`${got.length} pictures drawn in ${Math.round(performance.now() - start)} ms:`, got.join(', '))
console.log('stored:', await p.evaluate(() => chrome.storage.local.getBytesInUse?.()), 'bytes; errors:', tab.errors, p.errors)
await browser.close()
