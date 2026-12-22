import { expect, mock, test } from 'claude-code/testing'

import { emotify, padFor } from './emotify'

const GLYPHS = { KEKW: 'K', Pog: 'P', Pepega: 'G', Clap: 'C', EZ: 'E', forsenE: 'F', 'D:': 'D' }
const PAD = padFor(3)
const swap = (text: string) => emotify(text, GLYPHS, PAD)
const g = (name: keyof typeof GLYPHS) => GLYPHS[name] + PAD

test('the pad is a real space, then blanks no trim eats, one cell each', async () => {
  expect(PAD).toBe(' \u2800')
  expect(padFor(4)).toBe(' \u2800\u2800')
  expect(swap('gg EZ').trimEnd()).toBe(`gg ${g('EZ')}`)
})

test('swaps a name standing alone, neighbours separately', async () => {
  expect(swap('it works Pog')).toBe(`it works ${g('Pog')}`)
  expect(swap('Pepega Clap')).toBe(`${g('Pepega')} ${g('Clap')}`)
})

test('keeps punctuation around the name', async () => {
  expect(swap('lol KEKW.')).toBe(`lol ${g('KEKW')}.`)
  expect(swap('(forsenE)')).toBe(`(${g('forsenE')})`)
  expect(swap('**Pog**')).toBe(`**${g('Pog')}**`)
})

test('D: is an emote, a drive letter is not', async () => {
  expect(swap('you deleted prod D:')).toBe(`you deleted prod ${g('D:')}`)
  expect(swap('D:, really')).toBe(`${g('D:')}, really`)
  expect(swap('D:\games and D:/games')).toBe('D:\games and D:/games')
})

test('leaves partial words, other casing and object keys alone', async () => {
  const text = 'Pogchamp KEKWait kekw Pog.png xPepega constructor toString __proto__'
  expect(swap(text)).toBe(text)
})

test('leaves code alone', async () => {
  const text = ['`KEKW` and `a KEKW b`', '```c', 'int KEKW = 1; // Pepega', '```', '~~~', 'Pog', '~~~'].join('\n')
  expect(swap(text)).toBe(text)
  expect(swap('`x` KEKW `y`')).toBe(`\`x\` ${g('KEKW')} \`y\``)
  expect(swap('```\nKEKW\n```\nKEKW')).toBe(`\`\`\`\nKEKW\n\`\`\`\n${g('KEKW')}`)
})

test('keeps whitespace and newlines as written', async () => {
  expect(swap('a  KEKW\n\n- Pog\tb')).toBe(`a  ${g('KEKW')}\n\n- ${g('Pog')}\tb`)
})

const reply = { text: 'it works Pog', isFirstOfReply: true }
const packFile = JSON.stringify({ cells: 3, glyphs: GLYPHS })

for (const [term, want] of [['WezTerm', `it works ${g('Pog')}`], ['vscode', 'it works Pog']] as const) {
  test(`draws ${term === 'WezTerm' ? 'glyphs' : 'plain names'} under TERM_PROGRAM=${term}`, async ($, on) => {
    mock.env(on, { TERM_PROGRAM: term, HOME: '/home/baj' })
    mock.store(on)
    on('fs.read', (_, e) => {
      // The engine resolves the path against the host's drive, so only the tail is portable
      if (!e.path.replaceAll('\\', '/').endsWith('/home/baj/.twitch-emotes/emotes.json')) throw new Error(`unexpected read of ${e.path}`)
      return { value: packFile }
    })
    let drawn: string | undefined
    on('ui.render', { component: 'AssistantMessage' }, ($$, e) => {
      drawn = e.props.text
      const { Text } = $$.ui.resolve(e)
      return <Text>{e.props.text}</Text>
    })
    await $.ui.mount({ plugin: 'twitch-emotes', surface: 'terminal', component: 'AssistantMessage', props: reply })
    expect(drawn).toBe(want)
  })
}

for (const [built, want] of [[true, `it works ${g('Pog')}`], [false, 'it works Pog']] as const) {
  test(`Zed draws ${built ? 'glyphs once its font is built' : 'plain names until its font is built'}`, async ($, on) => {
    mock.env(on, { TERM_PROGRAM: 'zed', HOME: '/home/baj' })
    mock.store(on)
    on('fs.read', (_, e) => {
      const path = e.path.replaceAll('\\', '/')
      if (path.endsWith('/.twitch-emotes/emotes.json')) return { value: packFile }
      if (path.endsWith('/.twitch-emotes/zed.json') && built) return { value: '{}' }
      throw new Error(`no ${e.path}`)
    })
    let drawn: string | undefined
    on('ui.render', { component: 'AssistantMessage' }, ($$, e) => {
      drawn = e.props.text
      const { Text } = $$.ui.resolve(e)
      return <Text>{e.props.text}</Text>
    })
    await $.ui.mount({ plugin: 'twitch-emotes', surface: 'terminal', component: 'AssistantMessage', props: reply })
    expect(drawn).toBe(want)
  })
}

test('tells the model which emotes exist, only where they draw', async ($, on) => {
  mock.env(on, { TERM_PROGRAM: 'WezTerm', HOME: '/home/baj' })
  mock.store(on)
  on('fs.read', () => ({ value: packFile }))
  on('prompt.compose', () => ({ sections: [{ id: 'intro', text: 'hi', scope: 'shared' }] }))
  const { sections } = await $.prompt.compose({ model: 'claude-opus-5-5', promptModel: 'claude-opus-5-5', surfaces: ['terminal'], tools: [], outputStyle: null, traits: [] })
  expect(sections.map(s => s.id)).toEqual(['intro', 'twitch-emotes:emotes'])
  expect(sections[1]!.text).toContain('KEKW Pog Pepega')
})

test('the model can add an emote, and junk names never reach the command line', async ($, on) => {
  mock.env(on, { TERM_PROGRAM: 'WezTerm', HOME: '/home/baj' })
  mock.store(on)
  on('fs.read', () => ({ value: packFile }))
  const ran: string[][] = []
  on('process.run', (_, e) => {
    ran.push([...e.argv])
    return { value: { exitCode: 0, stdout: 'added ppL', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  const tool = 'mcp__twitch-emotes__add_emote'
  expect((await $.tool.call({ tool, name: 'ppL' })).result).toBe('added ppL')
  expect(ran.at(-1)!.slice(-2)).toEqual(['add', 'ppL'])
  const before = ran.length
  for (const bad of [{ name: '--dir' }, { name: 'a b' }, { name: '@3' }, { name: 'ppL', url: 'file:///etc/passwd' }, { name: 'ppL', url: 'https://x --dir /' }]) {
    expect((await $.tool.call({ tool, ...bad })).isError).toBe(true)
  }
  expect(ran.length).toBe(before)
})

test('/emotes channel hands the name to the font tool and draws from the new pack, and refuses anything that is not a name', async ($, on) => {
  mock.env(on, { TERM_PROGRAM: 'WezTerm', HOME: '/home/baj' })
  mock.store(on)
  on('prompt.compose', () => ({ sections: [] }))
  let glyphs: Record<string, string> = GLYPHS
  on('fs.read', () => ({ value: JSON.stringify({ cells: 3, glyphs }) }))
  const ran: string[][] = []
  on('process.run', (_, e) => {
    ran.push([...e.argv])
    glyphs = { xqcL: 'X', ...GLYPHS }
    return { value: { exitCode: 0, stdout: '1 emotes from xQc', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  const emotes = (args: string) => $.command.run({ command: 'emotes', args, origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } })
  for (const bad of ['channel', 'channel --dir', 'channel a b', 'channel -x', 'channel $(x)']) expect(JSON.stringify(await emotes(bad))).toContain('Usage')
  expect(ran.length).toBe(0)
  expect(JSON.stringify(await emotes('channel xqc'))).toContain('1 emotes from xQc')
  expect(ran.at(-1)!.slice(-2)).toEqual(['channel', 'xqc'])
  await emotes('channel https://www.twitch.tv/xqc')
  expect(ran.at(-1)!.at(-1)).toBe('https://www.twitch.tv/xqc')
  const { sections } = await $.prompt.compose({ model: 'claude-opus-5-5', promptModel: 'claude-opus-5-5', surfaces: ['terminal'], tools: [], outputStyle: null, traits: [] })
  expect(sections[0]!.text).toContain('The most used ones: xqcL KEKW')
})

test('/emotes tone: chat unless told otherwise, kept, and every mode has the limits', async ($, on) => {
  mock.env(on, { TERM_PROGRAM: 'WezTerm', HOME: '/home/baj' })
  mock.store(on)
  on('fs.read', () => ({ value: packFile }))
  on('prompt.compose', () => ({ sections: [] }))
  const facts = { model: 'claude-opus-5-5', promptModel: 'claude-opus-5-5', surfaces: ['terminal'], tools: [], outputStyle: null, traits: [] } as const
  const prompt = async () => (await $.prompt.compose(facts)).sections[0]!.text
  const emotes = async (args: string) => JSON.stringify(await $.command.run({ command: 'emotes', args, origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } }))

  // Before any prompt was composed it can't know whether a guard skips it, so it says where that happens
  expect(await emotes('tone chat')).toContain('Team and Enterprise')
  const seen: Record<string, string> = { chat: await prompt() }
  expect(await emotes('tone')).toContain('Tone is chat')
  for (const mode of ['light', 'off']) {
    const said = await emotes(`tone ${mode}`)
    expect(said).toContain(`Tone is ${mode}, from your next message on.`)
    expect(said).not.toContain('Enterprise')
    seen[mode] = await prompt()
    expect(await emotes('tone')).toContain(`Tone is ${mode}`)
  }
  expect(await emotes('tone loud')).toContain('Tone is off')
  expect(seen.chat).toContain('talk like a Twitch chatter')
  expect(seen.light).toContain('Keep your normal voice')
  expect(seen.off).toContain('Do not start using them')
  for (const text of Object.values(seen)) {
    for (const must of ['never in code, comments, commit messages', 'bad news and errors are said plainly', 'the person seems upset', "user's own instructions win", 'no race-coded']) expect(text).toContain(must)
    expect(text.split('The most used ones')[0]!.length < 1300).toBe(true)
  }
})

test('the tone is chat on a fresh install', async ($, on) => {
  mock.env(on, { TERM_PROGRAM: 'WezTerm', HOME: '/home/baj' })
  mock.store(on)
  on('fs.read', () => ({ value: packFile }))
  on('prompt.compose', () => ({ sections: [] }))
  const { sections } = await $.prompt.compose({ model: 'claude-opus-5-5', promptModel: 'claude-opus-5-5', surfaces: ['terminal'], tools: [], outputStyle: null, traits: [] })
  expect(sections[0]!.text).toContain('talk like a Twitch chatter')
})
