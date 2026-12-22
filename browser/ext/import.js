// Turns a channel or a 7TV emote into a list of [name, picture URL]. Everything the APIs say is
// untrusted: names are only ever used as text, and picture URLs are built here from checked ids.
{
  // 7TV flags: sexual, rapid flashing, edgy, not allowed on Twitch (SevenTV/Common type.emote.go)
  const FLAGGED = 1 << 16 | 1 << 17 | 1 << 18 | 1 << 24
  const SEVENTV_ID = /^([0-9A-HJKMNP-TV-Z]{26}|[0-9a-f]{24})$/
  const SEVENTV_LINK = /^(?:https?:\/\/)?(?:www\.|old\.)?7tv\.app\/emotes\/([0-9A-Za-z]+)\/?(?:[?#].*)?$/
  const TWITCH_LINK = /^(?:https?:\/\/)?(?:www\.|m\.)?twitch\.tv\/(\w+)\/?(?:[?#].*)?$/i

  /** Pictures may only come from here, whatever ends up in storage. */
  globalThis.isEmoteUrl = url => typeof url === 'string' && /^https:\/\/cdn\.(7tv\.app|betterttv\.net|frankerfacez\.com)\/emote\/[\w/]+(\.webp)?$/.test(url)

  const goodName = name => typeof name === 'string' && name.length <= 100 && /^\S+$/.test(name) && /\p{L}/u.test(name)
  const list = x => Array.isArray(x) ? x : []

  const seventvUrl = id => SEVENTV_ID.test(id) ? `https://cdn.7tv.app/emote/${id}/2x.webp` : undefined

  /** JSON, undefined for a 404. Throws when the service can't be reached or is broken. */
  async function ask(url, options) {
    const r = await fetch(url, { credentials: 'omit', signal: AbortSignal.timeout(15_000), ...options })
    if (r.status === 404) return undefined
    if (!r.ok) throw new Error(`${new URL(url).host} said ${r.status}`)
    return r.json()
  }

  const SERVICES = {
    '7TV': async id => {
      const user = await ask(`https://7tv.io/v3/users/twitch/${id}`)
      return list(user?.emote_set?.emotes).map(e => ({
        name: e?.name, url: seventvUrl(e?.id),
        // Unlisted means 7TV's moderators did not approve it
        flagged: Boolean(e?.data?.flags & FLAGGED) || e?.data?.listed === false,
      }))
    },
    BTTV: async id => {
      const user = await ask(`https://api.betterttv.net/3/cached/users/twitch/${id}`)
      return [...list(user?.channelEmotes), ...list(user?.sharedEmotes)].map(e => ({
        name: e?.code, url: /^[0-9a-f]{24}$/.test(e?.id) ? `https://cdn.betterttv.net/emote/${e.id}/2x.webp` : undefined,
      }))
    },
  }

  const ffzEmotes = room => Object.values(room?.sets ?? {}).flatMap(s => list(s?.emoticons)).map(e => {
    const size = e?.urls?.[2] ? 2 : 1
    return {
      name: e?.name, url: Number.isInteger(e?.id) ? `https://cdn.frankerfacez.com/emote/${e.id}/${e.animated ? 'animated/' : ''}${size}` : undefined,
      flagged: e?.hidden === true || e?.modifier === true, // modifiers are effects on the emote before them
    }
  })

  /** { id, kind, title, login, emotes: [[name, url]], skipped, missing: [service that did not answer] } */
  globalThis.fetchChannel = async text => {
    const login = (TWITCH_LINK.exec(text.trim())?.[1] ?? text.trim().replace(/^@/, '')).toLowerCase()
    if (!/^\w{1,25}$/.test(login)) throw new Error('That is not a Twitch channel name.')

    // 7TV and BTTV only know the numeric Twitch id. FFZ has it for the channels it knows, so
    // the lookup service only hears about the others.
    const missing = []
    const room = await ask(`https://api.frankerfacez.com/v1/room/${login}`).catch(() => { missing.push('FFZ') })
    let twitch = room?.room?.twitch_id
    let title = room?.room?.display_name
    if (!Number.isInteger(twitch)) {
      const users = await ask(`https://api.ivr.fi/v2/twitch/user?login=${login}`)
        .catch(() => { throw new Error('Could not look up the channel. Are you offline? Try again in a moment.') })
      twitch = Number(users?.[0]?.id)
      title = users?.[0]?.displayName
      if (!Number.isInteger(twitch) || twitch <= 0) throw new Error(`There is no Twitch channel called ${login}.`)
    }

    const found = await Promise.all(Object.entries(SERVICES).map(([name, get]) => get(twitch).catch(() => { missing.push(name); return [] })))
    const emotes = new Map()
    let skipped = 0
    for (const e of [...found.flat(), ...ffzEmotes(room)]) {
      if (!goodName(e.name) || !e.url) continue
      if (e.flagged) skipped++
      else if (!emotes.has(e.name)) emotes.set(e.name, e.url)
    }
    if (!emotes.size) {
      throw new Error(missing.length ? `${missing.join(' and ')} did not answer. Try again in a moment.`
        : `${login} has no 7TV, BTTV or FFZ emotes${skipped ? ' that are safe to show' : ''}.`)
    }
    return {
      id: `channel:${login}`, kind: 'channel', login, title: typeof title === 'string' && title.length <= 50 ? title : login,
      emotes: [...emotes], skipped, missing,
    }
  }

  /** One emote, by its 7TV page link or its exact name. */
  globalThis.fetchEmote = async text => {
    const wanted = text.trim()
    const link = SEVENTV_LINK.exec(wanted)?.[1]
    const offline = () => { throw new Error('Could not reach 7TV. Are you offline? Try again in a moment.') }
    let emote
    if (link) {
      if (!SEVENTV_ID.test(link)) throw new Error('That is not a 7TV emote link.')
      emote = await ask(`https://7tv.io/v3/emotes/${link}`).catch(offline)
      if (!emote) throw new Error('7TV has no emote at that link.')
    } else {
      if (!goodName(wanted)) throw new Error('Type an emote name, or paste its 7tv.app link.')
      const query = 'query($q:String!){emotes(query:$q,limit:20,page:1,sort:{value:"popularity",order:DESCENDING},filter:{exact_match:true,case_sensitive:true}){items{id name}}}'
      const answer = await ask('https://7tv.io/v3/gql', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query, variables: { q: wanted } }),
      }).catch(offline)
      emote = list(answer?.data?.emotes?.items).find(e => e?.name === wanted)
      if (!emote) throw new Error(`7TV has no emote called exactly ${wanted}. Upper and lower case count.`)
    }
    const url = seventvUrl(emote.id)
    if (!goodName(emote.name) || !url) throw new Error('7TV sent something unusable for that emote.')
    return { id: `emote:${emote.id}`, kind: 'emote', title: emote.name, emotes: [[emote.name, url]], skipped: 0, missing: [] }
  }

  globalThis.isEmoteLink = text => SEVENTV_LINK.test(text.trim())
}
