// First install: the welcome page, its set-up buttons, and "Try it in this chat"
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { launch } from './browser.js'
import { SITES, setup } from './sites.js'

let browser
before(async () => { browser = await launch() })
after(() => browser?.close())
const sleep = ms => new Promise(r => setTimeout(r, ms))
const welcomes = async () => (await browser.tabs()).filter(t => t.url.endsWith('/welcome.html'))

test('the welcome page opens on install, not on an update', async () => {
  for (let i = 0; i < 40 && !(await welcomes()).length; i++) await sleep(50)
  const open = await welcomes()
  assert.equal(open.length, 1)
  await browser.closeTab(open[0].targetId)
  await browser.update()
  await sleep(700)
  assert.deepEqual(await welcomes(), [])
})

test('welcome page: one button per site copies the prompt and opens its settings', async () => {
  const page = await browser.open(`chrome-extension://${browser.extension}/welcome.html`)
  await page.evaluate(() => {
    window.opened = []
    chrome.tabs.create = async ({ url }) => { opened.push(url) }
    window.copied = []
    navigator.clipboard.writeText = async text => { copied.push(text) }
  })
  const got = await page.evaluate(async () => {
    document.querySelectorAll('.site button').forEach(b => b.click())
    await new Promise(r => setTimeout(r, 100))
    return { opened, same: copied.every(t => t === emotePrompt(custom)), copied: copied.length, picture: document.getElementById('emote').naturalWidth > 0 }
  })
  assert.deepEqual(got.opened, ['https://chatgpt.com/#settings/Personalization', 'https://claude.ai/settings/account', 'https://gemini.google.com/saved-info'])
  assert.ok(got.same && got.copied === 3 && got.picture)
  await page.cdp('Emulation.setDeviceMetricsOverride', { width: 760, height: 780, deviceScaleFactor: 1, mobile: false })
  mkdirSync('shots', { recursive: true })
  writeFileSync('shots/welcome.png', await page.shot())
  assert.deepEqual(page.errors, [])
})

test('"Try it in this chat" fills an empty box, leaves a draft alone, copies elsewhere', async () => {
  for (const [host, site] of Object.entries(SITES)) {
    const tab = await browser.open(`https://${host}/chat`, { '/chat': { body: site.html, headers: { 'content-security-policy': site.csp } } })
    await tab.evaluate(setup)
    const popup = await browser.open(`chrome-extension://${browser.extension}/popup.html`)
    const press = () => popup.evaluate(async host => {
      // The popup is a tab of its own here, so point it at the chat: the tab whose content script answers
      const all = await chrome.tabs.query({})
      window.copied = undefined
      navigator.clipboard.writeText = async text => { window.copied = text }
      const real = window.realSend ??= chrome.tabs.sendMessage.bind(chrome.tabs)
      chrome.tabs.sendMessage = async (_, m) => {
        const answers = await Promise.all(all.map(t => real(t.id, m).catch(() => undefined)))
        return answers.find(a => a !== undefined)
      }
      document.getElementById('said').hidden = true
      document.getElementById('try').click()
      for (let i = 0; i < 100 && document.getElementById('said').hidden; i++) await new Promise(r => setTimeout(r, 20))
      return { said: document.getElementById('said').textContent, copied, text: `${emotePrompt(custom)} Say hi.` }
    }, host)
    const box = () => tab.evaluate(() => document.querySelector('#composer [contenteditable]').textContent)
    let got = await press()
    assert.match(got.said, /has a draft/)
    assert.equal(got.copied, got.text)
    assert.equal(await box(), 'typing KEKW here')
    await tab.evaluate(() => { document.querySelector('#composer [contenteditable]').innerHTML = window.trustedTypes ? trustedTypes.createPolicy('x', { createHTML: s => s }).createHTML('<p><br></p>') : '<p><br></p>' })
    got = await press()
    assert.match(got.said, /in the message box/)
    assert.equal(await box(), got.text)
    assert.equal(got.copied, undefined)
    assert.equal((await tab.evaluate(() => document.querySelectorAll('#composer img').length)), 0)
    await tab.close()
    if (host === 'claude.ai') assert.match((await press()).said, /No ChatGPT, Claude or Gemini chat/)
    await popup.close()
  }
})
