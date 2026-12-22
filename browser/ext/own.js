// The form and list for the user's own emotes, on the popup and the welcome page
const $ = id => document.getElementById(id)
let custom = []

function say(text, bad = false) {
  $('said').textContent = text
  $('said').className = bad ? 'bad' : ''
  $('said').hidden = !text
}

const plural = n => `${n} emote${n === 1 ? '' : 's'}`

/** Lets the background do it and says how it went. */
async function run(message, done) {
  const buttons = document.querySelectorAll('form button, li button')
  buttons.forEach(b => { b.disabled = true })
  say('One moment...')
  const { ok, error } = await chrome.runtime.sendMessage(message).catch(e => ({ error: e.message }))
  document.querySelectorAll('form button, li button').forEach(b => { b.disabled = false })
  if (error) return say(error, true)
  say([
    done(ok),
    ok.skipped && `Left out ${ok.skipped} flagged or unapproved.`,
    ok.missing?.length && `${ok.missing.join(' and ')} did not answer, refresh later to get those.`,
    'Copy the prompt after this, so your chatbot knows.',
  ].filter(Boolean).join(' '))
  return true
}

$('add').onsubmit = async e => {
  e.preventDefault()
  const text = $('what').value
  if (!text.trim()) return say('Type a Twitch channel, or a 7TV emote name or link.', true)
  // Enter counts as the first button; a 7TV link can only be an emote
  const what = isEmoteLink(text) ? 'emote' : e.submitter?.value ?? 'channel'
  if (await run({ do: what, text }, got => what === 'emote' ? `Added ${got.title}.` : `Added ${plural(got.count)} from ${got.title}.`)) $('what').value = ''
}

function draw() {
  $('list').replaceChildren(...custom.map(source => {
    const li = document.createElement('li')
    const name = document.createElement('span')
    name.textContent = source.title
    name.title = source.emotes.slice(0, 60).map(e => e[0]).join(' ')
    const count = document.createElement('small')
    count.textContent = source.kind === 'channel' ? plural(source.emotes.length) : 'emote'
    const button = (sign, label, click) => {
      const b = document.createElement('button')
      b.textContent = sign
      b.title = label
      b.setAttribute('aria-label', `${label} ${source.title}`)
      b.onclick = click
      return b
    }
    li.append(name, count)
    if (source.kind === 'channel') li.append(button('↻', 'Refresh', () => run({ do: 'refresh', id: source.id }, got => `${got.title} now has ${plural(got.count)}.`)))
    li.append(button('✕', 'Remove', () => run({ do: 'remove', id: source.id }, () => `Removed ${source.title}.`)))
    return li
  }))
}

chrome.storage.local.get({ custom: [] }).then(v => {
  custom = v.custom
  draw()
})
chrome.storage.onChanged.addListener(changes => {
  if (!changes.custom) return
  custom = changes.custom.newValue ?? []
  draw()
})
