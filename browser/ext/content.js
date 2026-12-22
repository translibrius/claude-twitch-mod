// Draws emotes in assistant messages without breaking the framework that owns them.
//
// The site keeps pointers to its text nodes and will write to, move or remove them at any time, so
// a text node is never removed, wrapped or replaced. It stays in place and keeps only the text after
// the last emote; everything before that goes into nodes of ours in front of it:
//
//   site:  "so KEKW it works"     DOM:  "so " <img KEKW> [" it works"]   <- still the site's own node
//
// Whatever the site then does still works: append to the node, overwrite it (we see the full text come
// back and split it again), insert before or after it, remove it (we clean up ours). A MutationObserver
// runs before the next paint, so the raw name does not flash in between.
{
  const SKIP = 'pre, code, code-block, .cm-editor, textarea, input, [contenteditable]:not([contenteditable="false"]), .katex, math, svg, script, style'
  const INLINE = 'a, b, strong, i, em, u, s, del, mark, span, sub, sup, small'
  const SETTLE_MS = 250

  const site = SITES[location.hostname]
  const message = site.replies
  const bundled = new Map(EMOTES.map((name, i) => [name, chrome.runtime.getURL(`emotes/${i}.webp`)]))
  const plain = new Set(PLAIN_EMOTES)
  let files = bundled // name -> picture; the user's own emotes on top, those are https URLs
  let words = new Set()
  const pictures = new Map() // https URL -> data: URL, or the promise of one

  const states = new WeakMap() // site's text node -> { full, tail, extras }
  const ours = new WeakSet() // the nodes we added
  let spare = [] // images the site just threw away; reused so a re-render does not restart them
  const settling = new Map() // text node -> when its last word counts as finished
  let timer = 0

  const isText = node => node?.nodeType === Node.TEXT_NODE
  const isComment = node => node.nodeType === Node.COMMENT_NODE // React and Angular use them as markers

  /** What the site thinks the node says. */
  function fullText(node) {
    const s = states.get(node)
    const now = node.data
    if (!s) return now
    if (now === s.tail) return s.full
    // Appended to what we left there, or overwritten? The tail starts right after an emote, so with a
    // space or punctuation, which an overwritten text only does by accident.
    const appended = s.tail ? now.startsWith(s.tail) : /^[\s.,!?;:)]/.test(now)
    return appended && !now.startsWith(s.full) ? s.full + now.slice(s.tail.length) : now
  }

  /** The character touching `node` on one side, '' at the edge of its paragraph. */
  function touching(node, side) {
    const step = side < 0 ? 'previousSibling' : 'nextSibling'
    for (;;) {
      let next = node[step]
      while (next && (isComment(next) || (!next.textContent && !next.matches?.('img, br')))) next = next[step]
      if (next) {
        // The next text node may have its first words in our nodes, which textContent covers
        return next.nodeType === Node.ELEMENT_NODE && !next.matches(INLINE + ', code')
          ? '' : next.textContent.at(side < 0 ? -1 : 0) ?? ''
      }
      node = node.parentNode
      if (!node?.matches?.(INLINE)) return ''
    }
  }

  /** Nothing after this node in its message: the spot where a streaming reply grows. */
  function isLast(node) {
    const root = node.parentElement.closest(message)
    for (let n = node; n && n !== root; n = n.parentNode) {
      for (let s = n.nextSibling; s; s = s.nextSibling) if (!isComment(s) && s.textContent.trim()) return false
    }
    return true
  }

  /** The page's CSP may refuse the emote CDNs, so the extension fetches the picture. Until then the alt text shows. */
  async function loadInto(img, url) {
    try {
      if (!pictures.has(url)) {
        pictures.set(url, chrome.runtime.sendMessage({ do: 'picture', url }).then(r => {
          if (!r?.ok) throw new Error(r?.error)
          pictures.set(url, r.ok)
          return r.ok
        }))
      }
      img.src = await pictures.get(url)
    } catch {
      pictures.delete(url) // offline, or the extension was just updated: the next one drawn tries again
    }
  }

  function setCustom(custom) {
    files = new Map(bundled)
    words = new Set()
    // Newest first, and the newest wins
    for (const { emotes } of custom.toReversed()) for (const [name, url] of emotes) files.set(name, url)
    for (const name of files.keys()) if (!bundled.has(name) && readsAsWord(name)) words.add(name)
  }

  function image(name) {
    const i = spare.findIndex(img => img.alt === name)
    if (i >= 0) return spare.splice(i, 1)[0]
    const img = document.createElement('img')
    img.className = 'llm-emote'
    img.alt = img.title = name
    const url = files.get(name)
    const ready = url.startsWith('https:') ? pictures.get(url) : url
    if (typeof ready === 'string') img.src = ready
    else loadInto(img, url)
    ours.add(img)
    return img
  }

  function draw(node, growing) {
    const s = states.get(node)
    const parent = node.parentElement
    if (!parent) {
      s?.extras.forEach(n => n.remove())
      states.delete(node)
      return
    }
    if (!s && !node.data.trim()) return
    const root = parent.closest(message)
    if (!root || parent.closest(SKIP)) return
    const full = fullText(node)
    const block = parent.closest('li, td, th, h1, h2, h3, h4, h5, h6')
    const split = (text, after) => splitEmotes(text, files, {
      plain, words, after,
      before: touching(s?.extras[0] ?? node, -1),
      paragraph: !block || !root.contains(block), // ChatGPT wraps whole replies in an li
    })
    const after = touching(node, 1)
    let parts = split(full, after)
    let hidden = 0
    // "Pog" may still become "Pogchamp" and "Classic" "Classic cars", so the very last word waits a moment
    if (parts && growing && parts.at(-1) === '' && isLast(node)) {
      const name = parts.at(-2)
      const shown = s?.full === full || spare.some(img => img.alt === name)
      if (!shown) {
        settling.set(node, performance.now() + SETTLE_MS)
        timer ||= setTimeout(settle, SETTLE_MS)
        // Hide the last word from the matcher, the rest can draw already
        parts = split(full + '\u200b', 'x')
        hidden = 1
      }
    }
    if (!parts) {
      if (s) restore(node, full)
      return
    }
    const tail = parts.pop().slice(0, hidden ? -1 : undefined)
    const old = s?.extras ?? []
    const extras = []
    parts.forEach((part, i) => {
      if (i % 2 === 0 && part === '') return
      const had = old[extras.length]
      const isImage = i % 2 === 1
      if (had && isText(had) !== isImage && (!isImage || had.alt === part)) {
        if (!isImage && had.data !== part) had.data = part
        extras.push(had)
      } else {
        const made = isImage ? image(part) : document.createTextNode(part)
        ours.add(made)
        extras.push(made)
      }
    })
    for (const n of old) if (!extras.includes(n)) n.remove()
    // Back to front, moving only what is not already in its place
    let next = node
    for (const n of extras.toReversed()) {
      if (n.nextSibling !== next || n.parentNode !== parent) parent.insertBefore(n, next)
      next = n
    }
    if (node.data !== tail) node.data = tail
    states.set(node, { full, tail, extras })
  }

  function restore(node, full = fullText(node)) {
    states.get(node)?.extras.forEach(n => n.remove())
    states.delete(node)
    if (node.data !== full) node.data = full
  }

  function siteTexts(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    const out = []
    while (walker.nextNode()) if (!ours.has(walker.currentNode)) out.push(walker.currentNode)
    return out
  }

  const allTexts = () => [...document.querySelectorAll(message)].flatMap(siteTexts)

  function settle() {
    timer = 0
    const now = performance.now()
    for (const [node, due] of settling) {
      if (due > now) continue
      settling.delete(node)
      if (node.isConnected) draw(node, false)
    }
    if (settling.size) timer = setTimeout(settle, Math.max(0, Math.min(...settling.values()) - now))
    observer.takeRecords()
  }

  const observer = new MutationObserver(records => {
    const dirty = new Set()
    const add = node => { if (isText(node) && !ours.has(node)) dirty.add(node) }
    for (const r of records) {
      if (r.type === 'characterData') {
        add(r.target)
        // Its edge moved, so a word in the text node beside it may have changed too
        add(r.target.previousSibling)
        add(r.target.nextSibling)
        continue
      }
      for (const n of r.removedNodes) {
        if (isText(n) && states.has(n)) dirty.add(n)
        else if (ours.has(n) && !isText(n) && !n.isConnected) spare.push(n)
        else if (n.nodeType === Node.ELEMENT_NODE) for (const img of n.querySelectorAll('img.llm-emote')) if (!img.isConnected) spare.push(img)
      }
      const inMessage = r.target.closest?.(message)
      for (const n of r.addedNodes) {
        if (!n.isConnected) continue
        if (isText(n)) { if (inMessage) add(n) }
        else if (n.nodeType !== Node.ELEMENT_NODE) continue
        else if (inMessage) siteTexts(n).forEach(add)
        else {
          if (n.matches(message)) siteTexts(n).forEach(add)
          else for (const m of n.querySelectorAll(message)) siteTexts(m).forEach(add)
        }
      }
      if (inMessage) {
        add(r.previousSibling)
        add(r.nextSibling)
      }
    }
    for (const node of dirty) draw(node, true)
    spare = []
    observer.takeRecords() // our own edits; the site can't have run in between
  })

  // Chrome copies an image as its alt text, but only as plain text. The rich half would carry a link
  // to our image, which is a broken picture anywhere it gets pasted.
  function onCopy(e) {
    const selection = getSelection()
    if (e.defaultPrevented || !selection.rangeCount || selection.isCollapsed) return
    const range = selection.getRangeAt(0)
    const holder = document.createElement('div')
    holder.append(range.cloneContents())
    const copies = holder.querySelectorAll('img.llm-emote')
    if (!copies.length) return
    for (const img of copies) img.replaceWith(img.alt)
    // toString() skips images, so names stand in for them while it runs. Nothing paints in between
    const swaps = [...document.querySelectorAll('img.llm-emote')].filter(img => range.intersectsNode(img)).map(img => [img, document.createTextNode(img.alt)])
    for (const [img, text] of swaps) img.replaceWith(text)
    const text = selection.toString()
    for (const [img, text] of swaps) text.replaceWith(img)
    observer.takeRecords()
    e.clipboardData.setData('text/plain', text)
    e.clipboardData.setData('text/html', holder.innerHTML)
    e.preventDefault()
  }

  /** Types into the empty message box, for the user to read and send. False if that did not work out. */
  async function fill(text) {
    const box = [...document.querySelectorAll(site.box)].find(b => b.offsetParent)
    const written = () => (box.value ?? box.textContent).replace(/\s+/g, ' ').trim() // editors swap in nbsp
    if (!box || written()) return false // never touch a draft
    box.focus()
    // The one way in that these editors treat like typing. Setting the text behind their back gets lost
    document.execCommand('insertText', false, text)
    await new Promise(r => setTimeout(r, 150))
    return written() === text
  }

  chrome.runtime.onMessage.addListener((m, sender, reply) => {
    if (m.do !== 'fill') return
    fill(m.text).then(reply)
    return true
  })

  const drawAll = () => allTexts().forEach(n => draw(n, false))
  const undoAll = () => {
    clearTimeout(timer)
    timer = 0
    settling.clear()
    allTexts().forEach(n => { if (states.has(n)) restore(n) })
  }

  let on = false
  function setOn(value) {
    if (value === on) return
    on = value
    if (on) {
      drawAll()
      document.addEventListener('copy', onCopy)
      observer.observe(document.body, { subtree: true, childList: true, characterData: true })
    } else {
      observer.disconnect()
      document.removeEventListener('copy', onCopy)
      undoAll()
    }
  }

  chrome.storage.local.get({ on: true, custom: [] }).then(v => {
    setCustom(v.custom)
    setOn(v.on)
  })
  chrome.storage.onChanged.addListener(changes => {
    if (changes.custom) {
      if (on) undoAll()
      setCustom(changes.custom.newValue ?? [])
      if (on) drawAll()
      observer.takeRecords()
    }
    if (changes.on) setOn(changes.on.newValue)
  })
}
