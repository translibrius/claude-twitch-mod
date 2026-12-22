import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'

import { splitBlocks } from './blocks'
import { flowWords } from './flow'
import { findTable, strikeLookup } from './strikes'

const NAMES = ['KEKW', 'Pog', 'Pepega', 'Clap', 'Broken']
const GLYPHS = Object.fromEntries(NAMES.map((name, i) => [name, String.fromCodePoint(0x100000 + i)]))
const split = (text: string) => splitBlocks(text, name => NAMES.includes(name))

// As heavy as the real ones, which run 6 to 12 KB
const png = (name: string) => `\x89PNG\r\n\x1a\n${name.padEnd(9000, '.')}`
// Same layout as emotefont.py writes, minus every table and field the mod does not read
function fakeFont(): Uint8Array {
  // Broken has a slot in the font but no picture in it
  const strikes = NAMES.map(name => '\0'.repeat(9) + (name === 'Broken' ? 'nope' : png(name)))
  const cblcAt = 64
  const cblc = new DataView(new ArrayBuffer(56 + 8 + 8 + 4 * (NAMES.length + 1)))
  cblc.setUint32(8, 56)
  cblc.setUint16(56, 1)
  cblc.setUint16(58, NAMES.length)
  cblc.setUint32(60, 8)
  cblc.setUint16(64, 1)
  cblc.setUint16(66, 17)
  cblc.setUint32(68, 4)
  let end = 0
  strikes.forEach((s, i) => cblc.setUint32(76 + 4 * i, (end += s.length)))
  const cbdtAt = cblcAt + cblc.byteLength
  const font = new Uint8Array(cbdtAt + 4 + end)
  const view = new DataView(font.buffer)
  const ascii = (at: number, s: string) => font.set(Uint8Array.from(s, c => c.charCodeAt(0)), at)
  view.setUint16(4, 2)
  ascii(12, 'CBDT')
  view.setUint32(20, cbdtAt)
  view.setUint32(24, 4 + end)
  ascii(28, 'CBLC')
  view.setUint32(36, cblcAt)
  view.setUint32(40, cblc.byteLength)
  font.set(new Uint8Array(cblc.buffer), cblcAt)
  ascii(cbdtAt + 4, strikes.join(''))
  return font
}
const FONT = fakeFont()
const base64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes))

/** A data dir as the released pack leaves it: no strikes folder. Returns the font reads made. */
function dataDir(on: On, { hasFont = true, anims = {} as Record<string, number[]> } = {}): { offset?: number; length?: number }[] {
  const reads: { offset?: number; length?: number }[] = []
  on('fs.read', (_, e) => {
    const path = e.path.replaceAll('\\', '/')
    if (path.endsWith('/.twitch-emotes/emotes.json')) return { value: JSON.stringify({ cells: 3, glyphs: GLYPHS }) }
    if (path.endsWith('/.twitch-emotes/generation')) return { value: '7\n' }
    if (path.endsWith('/.twitch-emotes/anim.json') && Object.keys(anims).length > 0) return { value: JSON.stringify(anims) }
    if (path.endsWith('/.twitch-emotes/anim.bin')) return { value: { base64: btoa('w'.repeat(e.length!)) } }
    if (!hasFont || !path.endsWith('/.twitch-emotes/font-7/TwitchEmotes.ttf')) throw new Error(`unexpected read of ${path}`)
    reads.push(e)
    return { value: { base64: base64(FONT.subarray(e.offset!, e.offset! + e.length!)) } }
  })
  return reads
}

const APP = { HOME: '/home/baj', CLAUDE_CODE_ENTRYPOINT: 'claude-desktop' }
const message = (text: string, more: { isSummary?: true } = {}) =>
  ({ plugin: 'twitch-emotes', surface: 'desktop', component: 'AssistantMessage', props: { text, isFirstOfReply: true, ...more } }) as const

const emotes = (args: string) => ({ command: 'emotes', args, origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } }) as const

/** Stands for the engine and any other mod beneath: says what text it was left to draw. */
function beneath(on: On): string[] {
  const drawn: string[] = []
  on('ui.render', { component: 'AssistantMessage' }, ($, e) => {
    drawn.push(e.props.text)
    const { Text } = $.ui.resolve(e)
    return <Text>beneath</Text>
  })
  return drawn
}

test('an emote ending a paragraph leaves the text, wherever the paragraph is', async () => {
  expect(split('it works Pog')).toEqual([{ text: 'it works', emotes: ['Pog'] }])
  expect(split('a\nb Pepega Clap\n')).toEqual([{ text: 'a\nb', emotes: ['Pepega', 'Clap'] }])
  expect(split('KEKW')).toEqual([{ text: '', emotes: ['KEKW'] }])
  expect(split('one\\\nKEKW')).toEqual([{ text: 'one', emotes: ['KEKW'] }])
  expect(split('# T\nyo KEKW\n\n- a\n- b\n\nx\n\ndone Pog\n\nbye')).toEqual([
    { text: '# T', emotes: [] },
    { text: 'yo', emotes: ['KEKW'] },
    { text: '\n- a\n- b\n\nx\n', emotes: [] },
    { text: 'done', emotes: ['Pog'] },
    { text: '\nbye', emotes: [] },
  ])
})

test('emotes anywhere else stay names', async () => {
  for (const text of [
    'no emotes', '', 'KEKW that broke', 'one KEKW\ntwo', 'kekw', 'x `KEKW`', '**so good Pog**', 'lol KEKW.',
    '- a KEKW', '1. a KEKW', '- a\n\n  loose KEKW\n\n- b', '- a\nlazy KEKW', '> q KEKW', '## T KEKW',
    '| a |\n|---|\n| KEKW', 'a | b\n--- | ---\nx | KEKW', 'a\n= KEKW', '    code KEKW', 'title KEKW\n---',
  ]) expect([text, split(text)]).toEqual([text, undefined])
})

test('never cuts inside a fence', async () => {
  for (const text of [
    '```\na\n\nb KEKW\n\nc\n```', '~~~\n```\n\nb KEKW\n~~~', '````\n```\n\nb KEKW\n````', '```\n```js\n\nb KEKW\n```',
    '```\n    ```\n\nb KEKW\n```', '```js\nstill streaming\n\nb KEKW', '- a\n  ```\n  x\n\n  b KEKW\n  ```',
    '    ```\n\n```\nx\n\nb KEKW\n```', 'b KEKW\n    ```\n    x\n    ```', '  ```\n    ```\nb KEKW',
  ]) expect([text, split(text)]).toEqual([text, undefined])
  expect(split('```\na KEKW\n```\nb KEKW')).toEqual([{ text: '```\na KEKW\n```', emotes: [] }, { text: 'b', emotes: ['KEKW'] }])
  expect(split('b KEKW\n```\na\n```')).toEqual([{ text: 'b', emotes: ['KEKW'] }, { text: '```\na\n```', emotes: [] }])
})

test('leaves a message whole when something in it reaches across paragraphs', async () => {
  expect(split('see [x] KEKW\n\n[x]: https://example.com')).toBe(undefined)
  expect(split('<details>\n\na KEKW\n\n</details>')).toBe(undefined)
  expect(split('<https://example.com> KEKW')).toEqual([{ text: '<https://example.com>', emotes: ['KEKW'] }])
})

test('cutting loses no text', async () => {
  const text = '# T\n\na Pog\n\n1. x\n\n   y KEKW\n\n2. z\n\n```c\n\nKEKW\n```\nb Pepega Clap\n\n| a |\n|---|\n| Pog |\n\nend'
  const back = split(text)!.map(b => [b.text, ...b.emotes].join(' ')).join('\n')
  expect(back.split(/\s+/)).toEqual(text.split(/\s+/))
})

test('finds the PNGs in the font', async () => {
  const cblc = findTable(FONT, 'CBLC')
  const images = findTable(FONT, 'CBDT').offset
  const find = strikeLookup(FONT.subarray(cblc.offset, cblc.offset + cblc.length))
  for (const name of ['KEKW', 'Pog', 'Clap']) {
    const { offset, length } = find(GLYPHS[name]!)!
    expect(String.fromCharCode(...FONT.subarray(images + offset, images + offset + length))).toBe(png(name))
  }
  expect(find(String.fromCodePoint(0x100000 + NAMES.length))).toBe(undefined)
  expect(() => findTable(FONT, 'glyf')).toThrow()
})

test('the app gets pictures beside the paragraph, read once', async ($, on) => {
  mock.env(on, APP)
  mock.store(on)
  const reads = dataDir(on)
  const ui = await $.ui.mount(message('intro\n\nit works Pepega Clap\n\nmore'))
  expect((await ui.findAll({ type: 'Markdown' })).map(m => m.text.trim())).toEqual(['intro', 'it works', 'more'])
  const images = await ui.findAll({ type: 'Image' })
  expect(images.map(i => i.props.alt)).toEqual(['Pepega', 'Clap'])
  expect(images.map(i => i.props.source)).toEqual([{ png: btoa(png('Pepega')) }, { png: btoa(png('Clap')) }])
  expect(await ui.keepsBeneath()).toBe(false)

  const before = reads.length
  await ui.redraw({ text: 'intro\n\nit works Pepega Clap\n\nmore and more', isFirstOfReply: true })
  expect(await ui.findAll({ type: 'Image' })).toHaveLength(2)
  expect(reads.length).toBe(before)
  await ui.unmount()
})

test('an animated emote plays its strip, a still one stays a picture', async ($, on) => {
  mock.env(on, APP)
  mock.store(on)
  dataDir(on, { anims: { KEKW: [10, 300, 6, 400], Pog: [] } })
  const ui = await $.ui.mount(message('yo KEKW Pog Clap'))
  const [svg, ...rest] = await ui.findAll({ type: 'Svg' })
  expect(rest).toHaveLength(0)
  expect(svg!.props.alt).toBe('KEKW')
  expect(svg!.props.source).toContain('translateX(-264px)')
  expect(svg!.props.source).toContain('400ms steps(6) infinite')
  expect(svg!.props.source).toContain(`base64,${btoa('w'.repeat(300))}"`)
  expect((await ui.findAll({ type: 'Image' })).map(i => i.props.alt)).toEqual(['Pog', 'Clap'])
  await ui.unmount()
})

for (const [entrypoint, want] of [['claude-desktop', ['anim.bin', 'anim.json']], ['cli', []]] as const) {
  test(`${entrypoint}: ${want.length > 0 ? 'fetches the animations it lacks, index last' : 'leaves the animations alone'}`, async ($, on) => {
    mock.env(on, { ...APP, CLAUDE_CODE_ENTRYPOINT: entrypoint })
    mock.store(on)
    dataDir(on)
    on('fs.write', () => ({ value: undefined }))
    const got: string[] = []
    on('process.run', (_, e) => {
      got.push(e.argv.at(-1)!.split('/').at(-1)!)
      return { value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    })
    on('command.register', () => ({ value: undefined }) as never)
    on('tool.register', () => ({ value: undefined }) as never)
    on('session.start', (_, e) => ({ cwd: e.cwd }) as never)
    await $.session.start({ source: 'startup', cwd: '/home/baj' } as never)
    for (let i = 0; i < 50 && got.length < want.length; i++) await Promise.resolve()
    expect(got).toEqual([...want])
  })
}

test('strips past what one drawing may hold fall back to stills', async ($, on) => {
  mock.env(on, APP)
  mock.store(on)
  dataDir(on, { anims: { KEKW: [0, 20_000, 30, 2000] } })
  const ui = await $.ui.mount(message(Array(10).fill('yo KEKW').join('\n\n')))
  expect(await ui.findAll({ type: 'Svg' })).toHaveLength(3)
  expect(await ui.findAll({ type: 'Image' })).toHaveLength(7)
  await ui.unmount()
})

test('a paragraph that may wrap is handed over word by word', async () => {
  const words = (text: string) => flowWords(text)?.map(w => w.replace('&#8203;', '|').replace('&nbsp;', ''))
  expect(words('gg **all in** *one* `cargo x ship` [the docs](https://x.y/z), ok?')).toEqual(
    ['gg', '**all**', '**in**', '*one*', '`cargo x ship`', '[the docs](https://x.y/z),', 'ok?'])
  // Only what is drawn counts as length, not the address
  const link = `[the session](#local_${'0'.repeat(36)})`
  expect(words(`ask ${link} ok`)).toEqual(['ask', link, 'ok'])
  // Alone on a line these would turn into a list, a heading, a quote
  expect(words('a - b 1. c # d')).toEqual(['a', '|-', 'b', '|1.', 'c', '|#', 'd'])
  expect(words("it's 5.5M (gp) + tax, no?")).toEqual(["it's", '|5.5M', '|(gp)', '|+', 'tax,', 'no?'])
  for (const odd of ['a\nb', 'a snake_case b', 'a **b', 'a **b `c` d** e', 'x < y', 'R&D', 'a ~~b~~', '\\*a', 'x '.repeat(200), `\`${'c'.repeat(50)}\``, `[${'long '.repeat(10)}name](https://x.y)`]) {
    expect(flowWords(odd)).toBeUndefined()
  }
})

test('the emote follows the last word of a long paragraph', async ($, on) => {
  mock.env(on, APP)
  mock.store(on)
  dataDir(on)
  const long = 'this one is long enough that it will wrap somewhere before the end of it'
  const ui = await $.ui.mount(message(`${long} KEKW`))
  const drawn = await ui.findAll({ type: 'Markdown' })
  expect(drawn.map(m => m.text.replace('&nbsp;', '')).join(' ')).toBe(long)
  expect(await ui.findAll({ type: 'Image' })).toHaveLength(1)
  await ui.redraw({ text: `${long}\nwith a line break KEKW`, isFirstOfReply: true })
  expect(await ui.findAll({ type: 'Markdown' })).toHaveLength(1)
  await ui.unmount()
})

test('a resumed session drawing every message at once', async ($, on) => {
  mock.env(on, APP)
  mock.store(on)
  dataDir(on)
  const all = await Promise.all(NAMES.slice(0, 4).map((name, i) => $.ui.mount({ ...message(`yo ${name}`), requestId: `m${i}` })))
  for (const ui of all) expect(await ui.findAll({ type: 'Image' })).toHaveLength(1)
})

test('adding an emote reads the new font', async ($, on) => {
  mock.env(on, APP)
  mock.store(on)
  const reads = dataDir(on)
  on('process.run', () => ({ value: { exitCode: 0, stdout: 'KEKW was already in, source updated', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  const ui = await $.ui.mount(message('yo KEKW'))
  const before = reads.length
  await $.tool.call({ tool: 'mcp__twitch-emotes__add_emote', name: 'KEKW', url: 'https://example.com/kekw.png' })
  expect(await ui.findAll({ type: 'Image' })).toHaveLength(1)
  expect(reads.length).toBe(before * 2)
})

test('a wall of emotes still draws', async ($, on) => {
  mock.env(on, APP)
  mock.store(on)
  dataDir(on)
  const ui = await $.ui.mount(message(Array(60).fill('yo KEKW').join('\n\n')))
  expect(await ui.findAll({ type: 'Image' })).toHaveLength(60)
  await ui.unmount()
})

test('an emote with no picture stays a name', async ($, on) => {
  mock.env(on, APP)
  mock.store(on)
  dataDir(on)
  const drawn = beneath(on)
  const some = await $.ui.mount(message('a KEKW\n\nb Broken\n\nc Broken Pog'))
  expect((await some.findAll({ type: 'Markdown' })).map(m => m.text.trim())).toEqual(['a', 'b Broken', 'c Broken'])
  expect(drawn).toEqual([])
  const none = await $.ui.mount(message('b Broken'))
  expect(await none.findAll({ type: 'Image' })).toHaveLength(0)
  expect(drawn).toEqual(['b Broken'])
})

test('no font, no emote at a line end, a summary or another surface: drawn as if the mod was not there', async ($, on) => {
  mock.env(on, APP)
  mock.store(on)
  dataDir(on, { hasFont: false })
  const drawn = beneath(on)
  await $.ui.mount(message('it works Pog'))
  await $.ui.mount(message('Pog, it works'))
  await $.ui.mount(message('summed up Pog', { isSummary: true }))
  await $.ui.mount({ ...message('on the phone Pog'), surface: 'mobile' })
  await $.ui.mount({ ...message('in the editor Pog'), surface: 'vscode' })
  await $.ui.mount({ ...message('some other terminal Pog'), surface: 'terminal' })
  expect(drawn).toEqual(['it works Pog', 'Pog, it works', 'summed up Pog', 'on the phone Pog', 'in the editor Pog', 'some other terminal Pog'])
})

test('/emotes off and on works in the app', async ($, on) => {
  mock.env(on, APP)
  mock.store(on)
  dataDir(on)
  beneath(on)
  const ui = await $.ui.mount(message('it works Pog'))
  expect(await ui.findAll({ type: 'Image' })).toHaveLength(1)
  await $.command.run(emotes('off'))
  expect(await ui.findAll({ type: 'Image' })).toHaveLength(0)
  await $.command.run(emotes('on'))
  expect(await ui.findAll({ type: 'Image' })).toHaveLength(1)
})

for (const [where, env, surfaces] of [
  ['attached', { HOME: '/home/baj' }, ['desktop']],
  ['not attached yet', APP, []],
] as const) {
  test(`tells the model about the emotes in the app, ${where}`, async ($, on) => {
    mock.env(on, env)
    mock.store(on)
    dataDir(on)
    on('prompt.compose', () => ({ sections: [] }))
    const ask = { model: 'claude-opus-5-5', promptModel: 'claude-opus-5-5', surfaces: [...surfaces], tools: [], outputStyle: null, traits: [] }
    const { sections } = await $.prompt.compose(ask)
    expect(sections.map(s => s.id)).toEqual(['twitch-emotes:emotes'])
    expect(sections[0]!.text).toContain('KEKW Pog Pepega')
    expect(sections[0]!.text).not.toContain('erminal')
    await $.command.run(emotes('off'))
    expect((await $.prompt.compose(ask)).sections).toEqual([])
  })
}
