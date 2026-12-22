import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import '../ext/match.js'
import '../ext/emotes.js'
import '../ext/prompt.js'
import '../ext/sites.js'

const NAMES = new Set(['KEKW', 'Pog', 'Pepega', 'Clap', 'EZ', 'forsenE', 'D:', 'Classic'])
const plain = new Set(['Clap', 'Classic', 'D:'])
// Emotes come out as <name>
const draw = (text, opts) => splitEmotes(text, NAMES, opts)?.map((p, i) => i % 2 ? `<${p}>` : p).join('') ?? text
const same = (text, opts) => assert.equal(draw(text, opts), text)

test('a name standing alone, neighbours separately, whitespace kept', () => {
  assert.equal(draw('it KEKW works Pog'), 'it <KEKW> works <Pog>')
  assert.equal(draw('Pepega Clap'), '<Pepega> <Clap>')
  assert.equal(draw('a  KEKW\n\n Pog\tb'), 'a  <KEKW>\n\n <Pog>\tb')
})

test('punctuation around the name stays', () => {
  assert.equal(draw('lol KEKW.'), 'lol <KEKW>.')
  assert.equal(draw('(forsenE) “Pog” **Pog**, KEKW...'), '(<forsenE>) “<Pog>” **<Pog>**, <KEKW>...')
})

test('D: is an emote, a drive letter is not', () => {
  assert.equal(draw('you deleted prod D:'), 'you deleted prod <D:>')
  assert.equal(draw('D:, really'), '<D:>, really')
  same('D:\\games and D:/games')
})

test('partial words, other casing and object keys are left alone', () => {
  same('Pogchamp KEKWish kekw Pog.png xPepega constructor toString __proto__ x-KEKW')
})

test('text touching it in the next DOM node counts as the same word', () => {
  same('KEKW', { before: 'x' })
  same('KEKW', { after: 'x' })
  assert.equal(draw('KEKW', { before: '(', after: ')' }), '<KEKW>')
  assert.equal(draw('KEKW ', { after: 'x' }), '<KEKW> ')
})

test('names that are English words only draw as a tone tag', () => {
  same('Classic cars are nice', { plain })
  same('I like Classic rock', { plain })
  same('it broke again Classic.', { plain })
  same('Classic', { plain })
  same('Volkswagen Classic', { plain, paragraph: false })
  same('Classic', { plain, before: ' ', after: ' ' })
  assert.equal(draw('it broke again Classic', { plain }), 'it broke again <Classic>')
  assert.equal(draw('Pepega Clap nice one', { plain }), '<Pepega> <Clap> nice one')
})

test('unvetted names that could be words are tone tags only, even beside an emote', () => {
  for (const name of ['ok', 'Sure', 'WHAT', 'what', 'LOCKIN', '5Up', '!join', 'D:']) assert.ok(readsAsWord(name), name)
  for (const name of ['monkaS', 'catJAM', 'PogU', 'KEKWait', 'FeelsGoodMan', 'xqcL']) assert.ok(!readsAsWord(name), name)
  const words = new Set(['ok', 'Sure'])
  const names = new Set([...NAMES, ...words])
  const mine = text => splitEmotes(text, names, { words })?.map((p, i) => i % 2 ? `<${p}>` : p).join('') ?? text
  assert.equal(mine('Sure, that is ok with me. KEKW ok so Sure'), 'Sure, that is ok with me. <KEKW> ok so <Sure>')
  assert.equal(mine('that is ok.'), 'that is ok.')
})

test('own emotes lead the prompt, words after the clear ones, still within the limit', () => {
  const custom = [{ emotes: [['ok', ''], ['xqcL', ''], ['x'.repeat(31), '']] }, { emotes: [['KEKW', '']] }]
  const names = emotePrompt(custom).split('Some emotes you can use: ')[1].split(' ')
  assert.deepEqual(names.slice(0, 4), ['xqcL', 'KEKW', 'ok', 'Pepega'])
  assert.equal(names.filter(n => n === 'KEKW').length, 1)
  assert.ok(emotePrompt([{ emotes: Array.from({ length: 2000 }, (_, i) => [`peepoTest${i}X`, '']) }]).length <= 1400)
})

test('the shipped list and prompt', () => {
  assert.equal(new Set(EMOTES).size, EMOTES.length)
  for (const name of PLAIN_EMOTES) assert.ok(EMOTES.includes(name), name)
  const prompt = emotePrompt()
  for (const must of ['like a Twitch chatter', 'never in code', 'errors plainly', 'I seem upset', 'My other instructions win', 'No slurs']) assert.ok(prompt.includes(must), must)
  // The manifest names the sites too
  const manifest = JSON.parse(readFileSync(new URL('../ext/manifest.json', import.meta.url)))
  assert.deepEqual(Object.keys(SITES).map(host => `https://${host}/*`), manifest.content_scripts[0].matches)
  assert.ok(prompt.length <= 1500 && prompt.includes(' KEKW ') && prompt.includes(' catJAM '), prompt)
})
