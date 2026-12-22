// node tools/record.mjs <out dir>: plays a streamed reply on a test page with the real extension, saves timed frames
import { mkdirSync, writeFileSync } from 'node:fs'
import { launch } from '../test/browser.js'

const out = process.argv[2]
mkdirSync(out, { recursive: true })
const page = `<!doctype html><style>
body{margin:0;background:#17171c;color:#ececf1;font:19px/1.65 system-ui}
main{padding:26px 34px}
.me{margin:0 0 20px auto;width:fit-content;background:#2f2f3a;border-radius:18px;padding:9px 18px}
p{margin:0 0 14px} pre{background:#0d0d11;border-radius:10px;padding:13px 18px;margin:0 0 14px;font:16px/1.5 Consolas,monospace}
</style><main><div class="me">why is my build broken</div><div data-message-author-role="assistant" id="reply"></div></main>`
const REPLY = [
  'Found it. You committed node_modules KEKW all 1.2 GB of it.',
  'CI has been crying since 3am Sadge but the fix is one line:',
  '#echo node_modules >> .gitignore   # KEKW stays text in code',
  'Commit that and put some music on catJAM you earned it peepoClap',
  'Green build. You are free now LEVITATING',
]
const browser = await launch()
const tab = await browser.open('https://chatgpt.com/demo', { '/demo': { body: page } })
await tab.cdp('Emulation.setDeviceMetricsOverride', { width: 720, height: 440, deviceScaleFactor: 1.25, mobile: false })
await tab.evaluate(lines => {
  const reply = document.getElementById('reply')
  const steps = lines.flatMap((line, i) => line.replace('#', '').split(/(?<= )/).map((word, j) => [i, j, word, line[0] === '#']))
  let node
  const next = () => {
    const step = steps.shift()
    if (!step) return
    const [, j, word, code] = step
    if (j === 0) {
      const el = reply.appendChild(document.createElement(code ? 'pre' : 'p'))
      node = (code ? el.appendChild(document.createElement('code')) : el).appendChild(document.createTextNode(''))
    }
    node.appendData(word)
    setTimeout(next, 105)
  }
  setTimeout(next, 700)
}, REPLY)
const start = performance.now()
const times = []
while (performance.now() - start < 11500) {
  times.push(performance.now() - start)
  writeFileSync(`${out}/${String(times.length - 1).padStart(4, '0')}.png`, await tab.shot())
}
writeFileSync(`${out}/list.txt`, times.map((t, i) => `file '${String(i).padStart(4, '0')}.png'\nduration ${(((times[i + 1] ?? t + 60) - t) / 1000).toFixed(4)}`).join('\n'))
console.log(times.length, 'frames', tab.errors)
await browser.close()
