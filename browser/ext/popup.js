chrome.storage.local.get({ on: true }).then(v => { $('on').checked = v.on })
$('on').onchange = () => chrome.storage.local.set({ on: $('on').checked })

$('copy').onclick = async () => {
  await navigator.clipboard.writeText(emotePrompt(custom))
  $('copy').textContent = 'Copied'
  setTimeout(() => { $('copy').textContent = 'Copy prompt' }, 1500)
}

$('try').onclick = async () => {
  const text = `${emotePrompt(custom)} Say hi.`
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  // No answer: not a chat site, or a tab from before the install
  const filled = await chrome.tabs.sendMessage(tab.id, { do: 'fill', text }).catch(() => undefined)
  if (filled) return say('It is in the message box. Have a look, then send it.')
  await navigator.clipboard.writeText(text)
  say(filled === false ? 'Could not type into that box, or it has a draft in it. Copied instead: paste it yourself.'
    : 'No ChatGPT, Claude or Gemini chat in this tab (reload it if there is). Copied instead: paste it into a chat.')
}

$('setup').onclick = () => chrome.tabs.create({ url: chrome.runtime.getURL('welcome.html') })
