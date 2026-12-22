const SAMPLE = 'catJAM'
$('name').textContent = SAMPLE
$('emote').alt = SAMPLE
$('emote').src = `emotes/${EMOTES.indexOf(SAMPLE)}.webp`

$('sites').replaceChildren(...Object.values(SITES).map(site => {
  const row = document.createElement('div')
  row.className = 'site'
  const button = document.createElement('button')
  button.textContent = `Set up ${site.name}`
  button.onclick = async () => {
    await navigator.clipboard.writeText(emotePrompt(custom))
    await chrome.tabs.create({ url: site.settings })
    button.textContent = `Copied for ${site.name}`
  }
  const where = document.createElement('p')
  where.textContent = site.paste
  row.append(button, where)
  return row
}))
