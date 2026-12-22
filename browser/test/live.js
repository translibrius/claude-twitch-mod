// node test/live.js: loads the real pages, signed out, in the throwaway browser. Nothing is typed or sent.
// Checks what an imitation can't: that a reply element there gets drawn under the site's real headers.
import { launch } from './browser.js'

const browser = await launch()
await Promise.all([
  ['https://chatgpt.com/share/671bde76-16f4-8000-97f3-b92fa5122627', 'data-assistant-markdown-root', ''],
  ['https://claude.ai/', 'class', 'font-claude-response'],
  ['https://gemini.google.com/app', null, null],
].map(async ([url, attr, value]) => {
  try {
    const tab = await browser.open(url, null)
    const got = await tab.evaluate(async (attr, value) => {
      await new Promise(r => setTimeout(r, 4000))
      const reply = document.createElement(attr ? 'div' : 'message-content')
      if (attr) reply.setAttribute(attr, value)
      reply.append('real page KEKW yes')
      document.body.append(reply)
      await new Promise(r => setTimeout(r, 1500))
      const img = reply.querySelector('img')
      return { at: location.host + location.pathname, title: document.title, drawn: img?.alt ?? null, loaded: !!img?.naturalWidth, text: reply.textContent }
    }, attr, value)
    console.log(url, JSON.stringify(got))
    await tab.close()
  } catch (e) { console.log(url, 'failed:', e.message) }
}))
await browser.close()
