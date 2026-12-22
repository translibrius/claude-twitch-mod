// Finds emote names in a run of text. Same rules as claude-twitch-mod's emotify.ts: exact casing,
// its own word, punctuation around it allowed. No DOM in here, so node can test it.
{
  const LEAD = '([{"\'*_~“‘'
  const TRAIL = '.,!?;:)]}"\'*_~”’…'

  function findName(token, names) {
    let start = 0
    while (start < token.length && LEAD.includes(token[start])) start++
    // Longest first, so `D:` wins before its colon gets peeled off as punctuation
    for (let end = token.length; end > start; end--) {
      if (names.has(token.slice(start, end))) return [start, end]
      if (!TRAIL.includes(token[end - 1])) return
    }
  }

  /**
   * Could this name be an ordinary word? Channels name emotes "ok", "Sure" and "WHAT", and there is no
   * dictionary here, so only capitals in the middle (monkaS, catJAM, PogU) prove it is not one.
   */
  globalThis.readsAsWord = name => !/[a-z].*[A-Z]|[A-Z]{2}.*[a-z]/.test(name)

  /**
   * Returns [text, name, text, name, ..., text] (always odd length), or undefined without emotes.
   *
   * before / after: the character touching this text in the DOM, '' for none. `x<b>KEKW</b>` is not an emote.
   * plain: names that are also English words ("Classic"). They need to stand where a chatter puts a
   *   tone tag: last word of a paragraph, no punctuation after it, or right next to another emote.
   * words: stricter, tone tag only. For names nobody vetted ("ok", "Sure"): "KEKW ok so" is prose.
   * paragraph: false in lists, tables and headings, where a lone last word is usually just a word.
   */
  globalThis.splitEmotes = (text, names, { plain = new Set(), words: strict = new Set(), before = '', after = '', paragraph = true } = {}) => {
    const words = []
    for (const m of text.matchAll(/\S+/g)) {
      const end = m.index + m[0].length
      const glued = (m.index === 0 && before.trim() && !LEAD.includes(before)) ||
        (end === text.length && after.trim() && !TRAIL.includes(after))
      const hit = glued ? undefined : findName(m[0], names)
      words.push(hit && { at: m.index + hit[0], to: m.index + hit[1], end, name: m[0].slice(...hit) })
    }
    const sure = w => w && !plain.has(w.name) && !strict.has(w.name)
    const out = []
    let from = 0
    words.forEach((w, i) => {
      if (!w) return
      const toneTag = paragraph && i > 0 && i === words.length - 1 && w.to === w.end && !after
      const nextToOne = !strict.has(w.name) && (sure(words[i - 1]) || sure(words[i + 1]))
      if (!sure(w) && !toneTag && !nextToOne) return
      out.push(text.slice(from, w.at), w.name)
      from = w.to
    })
    if (out.length) return [...out, text.slice(from)]
  }
}
