// The same extension folder in a real Firefox. Matching and API parsing are browser-independent and tested elsewhere
import { after, before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { firefox, launchFirefox } from './firefox.js'
import { SITES, setup } from './sites.js'
import { DRAWN, REACT, RENDERERS, REPLY, stream } from './streaming.js'

const RECORDED = JSON.parse(readFileSync(new URL('api/recorded.json', import.meta.url)))
const PICTURE = readFileSync(new URL('../ext/emotes/3.webp', import.meta.url)).toString('base64')

describe('Firefox', { skip: !firefox && 'not installed' }, () => {
  let browser
  before(async () => { browser = await launchFirefox() })
  after(() => browser?.close())

  const chat = async (host, scripts = '') => {
    const site = SITES[host]
    const tab = await browser.open(`https://${host}/chat`, { '/chat': { body: site.html + scripts, headers: { 'content-security-policy': site.csp } }, ...REACT })
    await tab.evaluate(setup)
    return tab
  }

  test('the welcome page opened on install', async () => {
    for (let i = 0; i < 40 && !(await browser.tabs()).includes(`${browser.base}/welcome.html`); i++) await new Promise(r => setTimeout(r, 50))
    assert.ok((await browser.tabs()).includes(`${browser.base}/welcome.html`))
  })

  for (const host of Object.keys(SITES)) {
    test(`${host}: a React reply streams in, bundled pictures load under its CSP, copying gives names`, async () => {
      const tab = await chat(host, '<script src="/react.js"></script><script src="/react-dom.js"></script>')
      await tab.evaluate(RENDERERS.react)
      const got = await tab.evaluate(stream, REPLY, 22)
      assert.deepEqual([got.bad, got.drawn], [[], DRAWN])
      const more = await tab.evaluate(async () => {
        const imgs = [...document.querySelectorAll('img.llm-emote')]
        for (let i = 0; i < 100 && !imgs.every(i => i.naturalWidth); i++) await wait(20)
        getSelection().selectAllChildren(document.querySelector('#reply p'))
        document.execCommand('copy')
        return { loaded: imgs.every(i => i.naturalWidth), height: imgs[0].getBoundingClientRect().height, clipboard: await navigator.clipboard.readText() }
      })
      assert.ok(more.loaded && more.height > 20 && more.height < 30)
      assert.match(more.clipboard, /^it works KEKW and \(catJAM\) Pog also mid bold KEKW\. ok/)
      assert.deepEqual(tab.requests.filter(u => !u.startsWith(`https://${host}/`)), [])
      mkdirSync('shots', { recursive: true })
      writeFileSync(`shots/firefox-${host}.png`, await tab.shot())
      await tab.close()
    })
  }

  test('add a channel, draw it in an open Gemini tab, switch off and on, fill the message box', async () => {
    const tab = await chat('gemini.google.com')
    await tab.evaluate(() => { document.getElementById('reply').appendChild(document.createElement('p')).textContent = 'a peepoClap b and that is Okay' })
    const p = await browser.open(`${browser.base}/popup.html`)
    const said = await p.evaluate(async (recorded, picture) => {
      const back = await chrome.runtime.getBackgroundPage()
      back.fetch = async url => {
        const { hostname, pathname } = new URL(url)
        if (hostname.startsWith('cdn.')) return new back.Response(Uint8Array.from(atob(picture), c => c.charCodeAt(0)), { headers: { 'content-type': 'image/webp' } })
        return back.Response.json(recorded[pathname] ?? {}, { status: recorded[pathname] ? 200 : 404 })
      }
      document.getElementById('what').value = 'xqc'
      document.getElementById('channel').click()
      for (let i = 0; i < 100 && !/Added|not|no/.test(document.getElementById('said').textContent); i++) await new Promise(r => setTimeout(r, 20))
      return document.getElementById('said').textContent
    }, RECORDED, PICTURE)
    assert.match(said, /^Added 6 emotes from xQc/)
    const state = () => tab.evaluate(async () => {
      await wait(300)
      return [...document.querySelectorAll('img.llm-emote')].map(i => [i.alt, i.src.slice(0, 16), i.naturalWidth > 0])
    })
    assert.deepEqual(await state(), [['peepoClap', 'data:image/webp;', true], ['Okay', 'data:image/webp;', true]])
    await p.evaluate(() => document.getElementById('on').click())
    assert.deepEqual(await state(), [])
    await p.evaluate(() => document.getElementById('on').click())
    assert.equal((await state()).length, 2)

    await tab.evaluate(() => { document.querySelector('#composer p').replaceChildren(document.createElement('br')) })
    await tab.front() // as with the real popup, which leaves the chat the active tab
    const filled = await p.evaluate(async () => {
      const text = `${emotePrompt(custom)} Say hi.`
      const answers = await Promise.all((await chrome.tabs.query({})).map(t => chrome.tabs.sendMessage(t.id, { do: 'fill', text }).catch(() => undefined)))
      return { answers: answers.filter(a => a !== undefined), text }
    })
    assert.deepEqual(filled.answers, [true])
    assert.equal(await tab.evaluate(() => document.querySelector('#composer [contenteditable]').textContent.trim()), filled.text)
    writeFileSync('shots/firefox-popup.png', await p.shot())
    assert.deepEqual([...tab.errors, ...p.errors], [])
  })
})
