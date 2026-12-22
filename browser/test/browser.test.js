import { after, before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { launch } from './browser.js'
import { SITES, setup } from './sites.js'
import { DRAWN, REACT, RENDERERS, REPLY, stream } from './streaming.js'

let browser
before(async () => { browser = await launch() })
after(() => browser?.close())

async function open(host, scripts = false) {
  const site = SITES[host]
  const html = site.html + (scripts ? '<script src="/react.js"></script><script src="/react-dom.js"></script>' : '')
  const tab = await browser.open(`https://${host}/chat`, { '/chat': { body: html, headers: { 'content-security-policy': site.csp } }, ...REACT })
  await tab.evaluate(setup)
  tab.errors.length = 0
  return tab
}

describe('extension in a browser', { concurrency: 6, timeout: 50_000 }, () => {
  for (const host of Object.keys(SITES)) {
    test(`${host}: draws in replies only, bundled images load under its CSP`, async () => {
      const tab = await open(host, true)
      await tab.evaluate(RENDERERS.react)
      const got = await tab.evaluate(stream, REPLY, 7)
      assert.deepEqual(got.bad, [])
      assert.deepEqual(got.drawn, DRAWN)
      const state = await tab.evaluate(async () => {
        const imgs = [...document.querySelectorAll('img.llm-emote')]
        for (let i = 0; i < 100 && !imgs.every(i => i.complete); i++) await wait(20)
        const p = document.querySelector('#reply p')
        return {
          loaded: imgs.every(i => i.naturalWidth > 0), titles: imgs.every(i => i.title === i.alt),
          height: imgs[0].getBoundingClientRect().height, line: p.getBoundingClientRect().height,
          composer: document.getElementById('composer').innerHTML,
        }
      })
      assert.ok(state.loaded && state.titles)
      assert.ok(state.height > 20 && state.height < 30, `emote is ${state.height}px`)
      assert.ok(state.line < 27, `line grew to ${state.line}px`)
      assert.ok(state.composer.includes('><p>typing KEKW here</p></div>'))
      assert.deepEqual(tab.requests.filter(u => !u.startsWith(`https://${host}/`)), [], 'talked to someone else')
      assert.deepEqual(tab.errors, [])
      mkdirSync('shots', { recursive: true })
      const [a, b] = [await tab.shot(), await tab.evaluate(() => wait(400)).then(() => tab.shot())]
      writeFileSync(`shots/${host}.png`, a)
      assert.ok(!a.equals(b), 'nothing moved in 400 ms, animations are not running')
      await tab.close()
    })
  }

  for (const [name, renderer] of Object.entries(RENDERERS)) {
    test(`streaming, ${name}: text is right after every chunk, 6 random runs`, async () => {
      const text = name === 'append' || name === 'nodes' ? REPLY.replaceAll('\n\n', ' ') : REPLY
      await Promise.all([1, 22, 333, 4444, 55555, 666666].map(async seed => {
        const tab = await open('claude.ai', true)
        await tab.evaluate(renderer)
        const got = await tab.evaluate(stream, text, seed)
        assert.deepEqual(got.bad, [], `seed ${seed}`)
        assert.equal(got.seen, got.truth)
        if (name !== 'append' && name !== 'nodes') assert.deepEqual(got.drawn, DRAWN)
        else if (name === 'append') assert.equal(got.drawn.at(-1), 'Clap')
        // 'nodes' can cut a name in two; half a name in its own text node is left as text
        assert.deepEqual(tab.errors, [])
        await tab.close()
      }))
    })
  }

  test('React can rewrite, insert before, reorder, reuse and unmount around our nodes', async () => {
    const tab = await open('claude.ai', true)
    const bad = await tab.evaluate(async () => {
      const h = React.createElement
      const root = ReactDOM.createRoot(document.getElementById('reply'))
      const truth = document.createElement('div')
      const shadow = ReactDOM.createRoot(truth)
      const steps = [
        h('p', null, 'so KEKW it works'), h('p', null, 'Another answer entirely'), h('p', null, 'hi KEKW'),
        h('p', null, 'hello'), h('p', null, 'KEKW *bar'), h('p', null, 'KEKW ', h('em', null, 'bar')),
        h('p', null, h('b', { key: 1 }, 'x '), 'Pog yes'), h('p', null, false, 'Pog yes'),
        h('p', null, h('i', { key: 2 }, 'new '), 'Pog yes', ' KEKW'), h('p', null, null, 'Pog yes', null),
        [h('p', { key: 'a' }, 'one KEKW'), h('p', { key: 'b' }, 'two Pog x')],
        [h('p', { key: 'b' }, 'two Pog x'), h('p', { key: 'a' }, 'one KEKW')],
        [h('p', { key: 'b' }, 'x', 'Pog'), h('p', { key: 'a' }, 'KEKW', ' ', 'Pog')], null, h('p', null, 'back KEKW !'),
      ]
      const out = []
      for (const pause of [0, 300]) for (const [i, s] of steps.entries()) {
        ReactDOM.flushSync(() => { root.render(s); shadow.render(s) })
        pause ? await wait(pause) : await frame()
        if (seen() !== truth.textContent) out.push([i, pause, seen(), truth.textContent])
      }
      return { out, drawn: drawn() }
    })
    assert.deepEqual(bad, { out: [], drawn: ['KEKW'] })
    assert.deepEqual(tab.errors, [])
    await tab.close()
  })

  test('does not react to its own edits, and keeps the same image while the text grows', async () => {
    const tab = await open('claude.ai', true)
    await tab.evaluate(RENDERERS.react)
    const got = await tab.evaluate(async () => {
      let edits = 0
      render('so KEKW it')
      await wait(50)
      const img = document.querySelector('img.llm-emote')
      new MutationObserver(r => { edits += r.length }).observe(document.body, { subtree: true, childList: true, characterData: true })
      await wait(400)
      const idle = edits
      for (const t of ['so KEKW it w', 'so KEKW it works', 'so KEKW it works Pog yes']) { render(t); await frame() }
      return { idle, same: document.querySelector('img.llm-emote') === img, drawn: drawn() }
    })
    assert.deepEqual(got, { idle: 0, same: true, drawn: ['KEKW', 'Pog'] })
    await tab.close()
  })

  test('long chat: cost of a chunk does not grow with the chat', async () => {
    const tab = await open('claude.ai', true)
    const ms = await tab.evaluate(async () => {
      const make = n => {
        const f = document.createDocumentFragment()
        for (let i = 0; i < n; i++) {
          const m = document.createElement('div')
          m.className = 'font-claude-response'
          for (let j = 0; j < 20; j++) m.appendChild(document.createElement('p')).textContent = 'Some ordinary words about nothing much, and then a KEKW in the middle of it all. '.repeat(3)
          f.append(m)
        }
        return f
      }
      const chunks = async () => {
        const reply = document.querySelector('.font-claude-response')
        const node = reply.appendChild(document.createElement('p')).appendChild(document.createTextNode(''))
        const t = performance.now()
        for (let i = 0; i < 1000; i++) { node.data += i % 20 ? 'word ' : 'KEKW '; await null }
        return performance.now() - t
      }
      const small = await chunks()
      const main = document.querySelector('main')
      const t = performance.now()
      main.append(make(200)) // 4000 paragraphs, 12000 emotes
      await null
      const load = performance.now() - t
      return { small, load, big: await chunks(), n: drawn().length }
    })
    console.log(`    1000 chunks: ${ms.small.toFixed(0)} ms in an empty chat, ${ms.big.toFixed(0)} ms in one with ${ms.n} emotes; loading that chat ${ms.load.toFixed(0)} ms`)
    assert.ok(ms.n > 12000)
    assert.ok(ms.big < ms.small * 4 + 100)
    await tab.close()
  })

  test('popup: switch puts the text back and draws again, copy button works', async () => {
    const tab = await open('claude.ai', true)
    await tab.evaluate(RENDERERS.react)
    await tab.evaluate(async t => { render(t); await wait(320) }, REPLY)
    const popup = await browser.open(`chrome-extension://${browser.extension}/popup.html`)
    await popup.evaluate(() => new Promise(r => setTimeout(r, 100)))
    assert.equal(await popup.evaluate(() => document.getElementById('on').checked), true)
    const state = () => tab.evaluate(async () => { await wait(100); return { drawn: drawn(), same: document.getElementById('reply').textContent === truth() } })
    await popup.evaluate(() => document.getElementById('on').click())
    assert.deepEqual(await state(), { drawn: [], same: true })
    await popup.evaluate(() => document.getElementById('on').click())
    assert.deepEqual((await state()).drawn, DRAWN)
    await popup.evaluate(async () => { document.getElementById('copy').click(); await new Promise(r => setTimeout(r, 100)) })
    const label = await popup.evaluate(() => document.getElementById('copy').textContent)
    mkdirSync('shots', { recursive: true })
    writeFileSync('shots/popup.png', await popup.shot({ clip: { x: 0, y: 0, width: 280, height: 170, scale: 2 } }))
    assert.equal(label, 'Copied')
    assert.deepEqual(popup.errors, [])
    await tab.close()
  })
})

// Alone, because pasting needs the focus and the tests above keep switching tabs
test('copying a selection gives the names', async () => {
  const tab = await open('claude.ai', true)
  await tab.cdp('Page.bringToFront')
  await tab.evaluate(RENDERERS.react)
  await tab.evaluate(async () => {
    render('so KEKW it **works Pog** ok\n\nsecond catJAM line')
    await wait(50)
    getSelection().selectAllChildren(document.getElementById('reply'))
    const sink = document.body.appendChild(document.createElement('textarea'))
    const rich = document.body.appendChild(document.createElement('div'))
    rich.contentEditable = 'true'
    document.execCommand('copy')
    window.sink = sink
    window.rich = rich
    sink.focus()
  })
  const paste = () => tab.cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'v', code: 'KeyV', windowsVirtualKeyCode: 86, modifiers: 2, commands: ['paste'] })
  await paste()
  const text = await tab.evaluate(() => sink.value)
  await tab.evaluate(() => { rich.focus() })
  await paste()
  const html = await tab.evaluate(() => rich.innerHTML)
  assert.equal(text.replace(/\s*\n\s*/g, '|').trim(), 'so KEKW it works Pog ok|second catJAM line')
  assert.ok(html.includes('KEKW') && !html.includes('<img'), `rich text would show a broken image: ${html}`)
  assert.deepEqual(await tab.evaluate(() => [seen() === truth(), drawn()]), [true, ['KEKW', 'Pog', 'catJAM']])
  await tab.close()
})
