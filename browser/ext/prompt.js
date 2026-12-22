// The user's own emotes come first, then EMOTES, which is sorted best known first. Stops where
// ChatGPT's 1500 character field is nearly full.
globalThis.emotePrompt = (custom = [], limit = 1400) => {
  const mine = custom.flatMap(s => s.emotes.map(e => e[0]))
  const known = new Set(EMOTES)
  const clear = n => known.has(n) || !readsAsWord(n)
  const names = new Set([...mine.filter(clear), ...mine.filter(n => !clear(n)), ...EMOTES])
  let text = 'In casual chat, talk to me like a Twitch chatter: short, a bit of slang, usually one emote as a tone tag at the end of a line, never a wall. ' +
    'My browser draws emotes: a name written as its own word, spelled and cased exactly, shows as the picture. ' +
    'Only in chat replies: never in code, documents, emails or any text meant for someone else. ' +
    'Stay correct and complete, say bad news and errors plainly, and drop the act when the topic is serious or I seem upset. ' +
    'My other instructions win over this. No slurs, no race-coded emotes. Some emotes you can use:'
  for (const name of names) {
    if (name.length > 30) continue
    if (text.length + 1 + name.length > limit) break
    text += ' ' + name
  }
  return text
}
