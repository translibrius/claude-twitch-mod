// Imitations of each site: the markup around a reply, and the image rules of its CSP as served on 2026-12-22
// (gemini's list is shortened to google hosts; it has no emote CDN on it).
const PROSE = '<style>body{font:16px/1.6 system-ui;max-width:640px;margin:24px auto;padding:0 16px} img{display:block;max-width:100%;height:auto;margin:2em 0;border-radius:8px} [contenteditable]{border:1px solid #999;padding:8px;border-radius:8px}</style>'
const page = (title, body, box) => `<!doctype html><title>${title}</title>${PROSE}<main>${body}</main><div id="composer">${box.replace('>|<', ' contenteditable="true"><p>typing KEKW here</p><')}</div>`

export const SITES = {
  'chatgpt.com': {
    csp: "default-src 'self'; script-src 'self' 'unsafe-eval'; style-src 'unsafe-inline'; img-src * blob: data:",
    html: page('ChatGPT', '<ol data-conversation-transcript><li data-message-role="user"><div data-user-message-bubble="true">user says KEKW</div></li><li data-message-role="assistant"><div data-assistant-markdown data-assistant-markdown-root id="reply"></div></li></ol>', '<div id="prompt-textarea" class="ProseMirror">|</div>'),
  },
  'claude.ai': {
    csp: "script-src 'self' 'unsafe-eval'; img-src 'self' data: blob: https:",
    html: page('Claude', '<div data-testid="user-message"><p>user says KEKW</p></div><div data-is-streaming="true"><div class="font-claude-response"><div class="standard-markdown" id="reply"></div></div></div>', '<div class="ProseMirror">|</div>'),
  },
  'gemini.google.com': {
    csp: "default-src 'none'; script-src 'self' 'unsafe-eval'; style-src 'unsafe-inline'; img-src https://*.google.com https://*.gstatic.com blob: data:; require-trusted-types-for 'script'",
    html: page('Gemini', '<user-query><user-query-content>user says KEKW</user-query-content></user-query><model-response><message-content><div class="markdown" id="reply"></div></message-content></model-response>', '<rich-textarea><div class="ql-editor">|</div></rich-textarea>'),
  },
}

// Runs inside the page
export function setup() {
  // What a reader sees: emote images count as their name
  window.seen = (el = document.getElementById('reply')) => {
    const copy = el.cloneNode(true)
    copy.querySelectorAll('img.llm-emote').forEach(i => i.replaceWith(i.alt))
    return copy.textContent
  }
  window.drawn = () => [...document.querySelectorAll('img.llm-emote')].map(i => i.alt)
  window.frame = () => new Promise(r => { const c = new MessageChannel(); c.port1.onmessage = r; c.port2.postMessage(0) })
  window.wait = ms => new Promise(r => setTimeout(r, ms))
}
