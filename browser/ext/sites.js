// The chat sites. One redesigned something? Its line is here. Older markup stays listed on purpose:
// ChatGPT serves several generations at once.
//   replies: the bot's messages    box: where the user types    settings: the custom-instructions page
globalThis.SITES = {
  'chatgpt.com': {
    name: 'ChatGPT',
    replies: '[data-assistant-markdown-root], [data-markdown-text-style="assistant-message"], [data-dil-message-id], [data-message-author-role="assistant"]',
    box: '#prompt-textarea, [data-composer-input]',
    settings: 'https://chatgpt.com/#settings/Personalization',
    paste: 'Paste into “Custom instructions” and save.',
  },
  'claude.ai': {
    name: 'Claude',
    replies: '.font-claude-response, .font-claude-message',
    box: 'div.ProseMirror[contenteditable="true"]',
    settings: 'https://claude.ai/settings/account',
    paste: 'Paste into “Instructions” (or “Instructions for Claude”) and save. Not there? Look under Settings, “Your Claude”.',
  },
  'gemini.google.com': {
    name: 'Gemini',
    replies: 'message-content',
    box: 'rich-textarea .ql-editor',
    settings: 'https://gemini.google.com/saved-info',
    paste: 'Click Add under “Instructions for Gemini”, paste and submit.',
  },
}
