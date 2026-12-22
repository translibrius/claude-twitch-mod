import { afterEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import '../ext/import.js'

const RECORDED = JSON.parse(readFileSync(new URL('api/recorded.json', import.meta.url)))
const realFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = realFetch })

/** path -> answer; undefined is a 404, an Error is a service that is down. Returns the URLs asked for. */
function api(answers) {
  const asked = []
  globalThis.fetch = async (url, options = {}) => {
    const { pathname, search } = new URL(url)
    asked.push(url)
    const answer = answers[pathname + search] ?? answers[pathname]
    if (answer instanceof Error) throw answer
    return Response.json(typeof answer === 'function' ? answer(options) : answer ?? {}, { status: answer === undefined ? 404 : 200 })
  }
  return asked
}
const names = source => source.emotes.map(e => e[0])
const down = new TypeError('Failed to fetch')
const USERS = '/v2/twitch/user?login='

test('a channel on 7TV and FFZ, by name, @name or link; unapproved and letterless names stay out', async () => {
  for (const input of ['xqc', ' @xQc ', 'https://www.twitch.tv/xqc?a=b']) {
    const asked = api(RECORDED)
    const got = await fetchChannel(input)
    assert.equal(got.id, 'channel:xqc')
    assert.equal(got.title, 'xQc')
    assert.deepEqual(names(got).toSorted(), ['!roulette', 'Okay', 'WHAT?', 'WideHard', 'danse', 'peepoClap'])
    assert.equal(got.skipped, 1) // AlienRave, unlisted
    assert.deepEqual(got.missing, [])
    assert.ok(got.emotes.every(e => isEmoteUrl(e[1])))
    assert.ok(!asked.some(u => u.includes('ivr.fi')), 'FFZ knew the id, no need to ask anyone else')
  }
})

test('a channel that is only on BTTV and FFZ', async () => {
  api(RECORDED)
  const got = await fetchChannel('forsen')
  assert.equal(got.emotes.length, 6)
  assert.match(got.emotes[0][1], /^https:\/\/cdn\.betterttv\.net\/emote\/[0-9a-f]{24}\/2x\.webp$/)
})

test('a channel FFZ does not know, or while FFZ is down', async () => {
  const lookup = { [`${USERS}xqc`]: [{ id: '71092938', displayName: 'xQc' }] }
  api({ ...RECORDED, '/v1/room/xqc': undefined, ...lookup })
  let got = await fetchChannel('xqc')
  assert.ok(names(got).includes('peepoClap') && !names(got).includes('WideHard'))
  assert.deepEqual(got.missing, [])
  api({ ...RECORDED, '/v1/room/xqc': down, ...lookup })
  got = await fetchChannel('xqc')
  assert.deepEqual(got.missing, ['FFZ'])
})

test('one service down: the rest still comes, and it says so', async () => {
  api({ ...RECORDED, '/v3/users/twitch/71092938': down })
  const got = await fetchChannel('xqc')
  assert.deepEqual([names(got), got.missing], [['WideHard'], ['7TV']])
})

test('clear errors', async () => {
  const says = (work, text) => assert.rejects(work, e => (assert.match(e.message, text), true))
  api({ [`${USERS}nobodyhere`]: [] })
  await says(fetchChannel('nobodyhere'), /no Twitch channel called nobodyhere/)
  api({ [`${USERS}empty`]: [{ id: '5' }] })
  await says(fetchChannel('empty'), /no 7TV, BTTV or FFZ emotes/)
  api({ '/v1/room/x': down, [`${USERS}x`]: down, '/v3/gql': down })
  await says(fetchChannel('x'), /offline/)
  await says(fetchEmote('KEKW'), /offline/)
  const asked = api({})
  for (const bad of ['', 'a b', '../../v1', 'x?y=1', 'https://evil.example/xqc', 'x'.repeat(26)]) await says(fetchChannel(bad), /not a Twitch channel name/)
  await says(fetchEmote('two words'), /emote name/)
  assert.deepEqual(asked, [])
})

test('hostile answers never become a URL elsewhere or an odd name', async () => {
  const id = '01F61B1440000991F7SWQNMVX7'
  const tv = (name, more = {}) => ({ id, name, data: { flags: 0, listed: true, host: { url: '//evil.example' } }, ...more })
  api({
    '/v1/room/x': { room: { twitch_id: 7 }, sets: { 1: { emoticons: [null, { id: '1/../../x', name: 'ffzBad' }, { id: 3, name: 'ffzFx', modifier: true }, { id: 4, name: 'ffzOk', urls: { 1: 'https://evil.example/' } }] }, 2: null } },
    '/v3/users/twitch/7': { emote_set: { emotes: [
      tv('fineOne'), tv('two words'), tv(5), tv('x'.repeat(101)), tv('<img/src=x>'), tv('badId', { id: '../../evil' }), tv('badId2', { id: 'https://evil.example/a.png' }),
      tv('lewdOne', { data: { flags: 1 << 16 } }), tv('edgyOne', { data: { flags: 1 << 18 } }), tv('wideOne', { data: { flags: 1 << 8 } }), null, 'x',
    ] } },
    '/3/cached/users/twitch/7': { channelEmotes: 'nope', sharedEmotes: [{ id: 'javascript:1', code: 'bttvBad' }, { id: 'a'.repeat(24), code: 'fineOne' }] },
  })
  const got = await fetchChannel('x')
  // A name may look like markup: it is only ever set as text
  assert.deepEqual(names(got), ['fineOne', '<img/src=x>', 'wideOne', 'ffzOk'])
  assert.equal(got.skipped, 3)
  assert.ok(got.emotes.every(e => isEmoteUrl(e[1])))
  assert.equal(got.emotes[0][1], `https://cdn.7tv.app/emote/${id}/2x.webp`)
  assert.equal(got.title, 'x')
  for (const url of ['http://cdn.7tv.app/emote/a/2x.webp', 'https://cdn.7tv.app.evil.example/emote/a/2x.webp', 'https://evil.example/https://cdn.7tv.app/emote/a/2x.webp', 'https://cdn.7tv.app@evil.example/emote/a', 'https://cdn.7tv.app/emote/../x', undefined]) assert.ok(!isEmoteUrl(url), url)
})

test('one emote by link or exact name', async () => {
  const id = '01F6NTA4X80007X1R6PNS21T6E'
  api({
    [`/v3/emotes/${id}`]: { id, name: 'peepoGiggles' },
    '/v3/gql': ({ body }) => ({ data: { emotes: { items: JSON.parse(body).variables.q === 'peepoGiggles' ? [{ id: 'x', name: 'PeepoGiggles' }, { id, name: 'peepoGiggles' }] : [] } } }),
  })
  for (const input of [`https://7tv.app/emotes/${id}`, `7tv.app/emotes/${id}?x=1`, 'peepoGiggles']) {
    assert.deepEqual((await fetchEmote(input)).emotes, [['peepoGiggles', `https://cdn.7tv.app/emote/${id}/2x.webp`]])
  }
  await assert.rejects(fetchEmote('peepogiggles'), /exactly peepogiggles/)
  await assert.rejects(fetchEmote('7tv.app/emotes/01F6NTA4X80007X1R6PNS21T6F'), /no emote at that link/)
  await assert.rejects(fetchEmote('7tv.app/emotes/abc'), /not a 7TV emote link/)
})
