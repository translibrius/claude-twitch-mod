import { readFileSync } from 'node:fs'

const umd = p => ({ type: 'text/javascript', body: readFileSync(new URL(`../node_modules/${p}`, import.meta.url)) })
export const REACT = { '/react.js': umd('react/umd/react.development.js'), '/react-dom.js': umd('react-dom/umd/react-dom.development.js') }

export const REPLY = [
  'it works KEKW and (catJAM) **Pog** also mid **bold KEKW.** ok',
  'Pogchamp and KEKWish stay, `KEKW` too. Classic cars, but it broke again Classic',
  '```\nint KEKW = 1; // Pepega\n```',
  'last one Pepega Clap',
].join('\n\n')
export const DRAWN = ['KEKW', 'catJAM', 'Pog', 'KEKW', 'Classic', 'Pepega', 'Clap']

// Four ways a chat page can render a growing reply. Each gets the text so far, or the new piece.
export const RENDERERS = {
  // React keeps text nodes and overwrites, splits and removes them
  react: () => {
    const h = React.createElement
    const inline = s => s.split(/(\*\*[^*]+\*\*|`[^`]+`)/).map((p, i) => i % 2 ? h(p[0] === '`' ? 'code' : 'strong', { key: i }, p.replace(/^(\*\*|`)|(\*\*|`)$/g, '')) : p)
    const tree = text => text.split('\n\n').map((b, i) => b.startsWith('```') ? h('pre', { key: i }, h('code', null, b.replace(/```\n?/g, ''))) : h('p', { key: i }, inline(b)))
    const root = ReactDOM.createRoot(document.getElementById('reply'))
    const truth = document.createElement('div') // same tree outside any message, so never touched
    const shadow = ReactDOM.createRoot(truth)
    window.render = text => ReactDOM.flushSync(() => { root.render(tree(text)); shadow.render(tree(text)) })
    window.truth = () => truth.textContent
  },
  // Re-creates everything per chunk
  html: () => {
    const reply = document.getElementById('reply')
    const policy = trustedTypes.createPolicy('t', { createHTML: s => s })
    const html = text => text.split('\n\n').map(b => b.startsWith('```') ? `<pre><code>${b.replace(/```\n?/g, '')}</code></pre>` : `<p>${b.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/`([^`]+)`/g, '<code>$1</code>')}</p>`).join('')
    const truth = document.createElement('div')
    window.render = text => { reply.innerHTML = truth.innerHTML = policy.createHTML(html(text)) }
    window.truth = () => truth.textContent
  },
  // Appends to the text node it already has
  append: () => {
    const p = document.getElementById('reply').appendChild(document.createElement('p'))
    const node = p.appendChild(document.createTextNode(''))
    let last = ''
    window.render = text => { node.appendData(text.slice(last.length)); last = text }
    window.truth = () => last
  },
  // Adds a text node per chunk
  nodes: () => {
    const p = document.getElementById('reply').appendChild(document.createElement('p'))
    let last = ''
    window.render = text => { p.append(text.slice(last.length)); last = text }
    window.truth = () => last
  },
}

// Streams the text in random pieces and compares after every one: no lost, doubled or reordered text
export async function stream(text, seed) {
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const bad = []
  for (let i = 0; i < text.length;) {
    i = Math.min(text.length, i + 1 + Math.floor(rnd() * 12))
    render(text.slice(0, i))
    await frame()
    if (seen() !== truth()) { bad.push([text.slice(0, i), seen(), truth()]); break }
    if (rnd() < 0.04) await wait(280) // a stall: the last word settles, then the text goes on
  }
  await wait(320)
  return { bad, seen: seen(), truth: truth(), drawn: drawn() }
}
