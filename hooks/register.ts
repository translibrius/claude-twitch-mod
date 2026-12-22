import type { EngineInterface, Register } from 'claude-code'

import { splitBlocks } from './blocks'
import { drawBlocks, type Strip } from './draw'
import { emotify, padFor } from './emotify'
import { findTable, strikeLookup } from './strikes'

const PACK = 'https://github.com/translibrius/claude-twitch-mod/releases/latest/download'
const MARK = 'twitch-emotes'
const PROMPT_EMOTES = 150

// Goes into every session's prompt, so every word costs. `off` leaves the tone to the user's own instructions
const LIMITS =
  'Only in chat replies: never in code, comments, commit messages, PRs, documents, files or text meant for someone else. ' +
  'Answers stay correct and complete, bad news and errors are said plainly, and you drop the act when the topic is ' +
  "serious or the person seems upset. The user's own instructions win over this. No slurs, no race-coded emotes. "
const TONES = {
  chat:
    'In casual replies, talk like a Twitch chatter: short, a bit of slang, usually one emote as a tone tag at the ' +
    `end of a line, never a wall. ${LIMITS}`,
  light: `Keep your normal voice, with an emote at the end of a line now and then where it fits. ${LIMITS}`,
  off:
    'Where your instructions or the conversation call for Twitch-chat tone you can use them as a chatter would ' +
    `(one at the end of a line, not a wall). Do not start using them in conversations that are not already in that tone. ${LIMITS}`,
}
type Tone = keyof typeof TONES
const isTone = (x: unknown): x is Tone => typeof x === 'string' && Object.hasOwn(TONES, x)

type Pack = { cells: number; glyphs: Record<string, string> }
/** name -> [offset in anim.bin, length, frames, ms], [] for an emote that does not move */
type Anims = Record<string, number[]>
type Font = { path: string; images: number; find: ReturnType<typeof strikeLookup> }

// wezterm.lua in the data dir. The user's config calls it once; everything that can change
// lives here so the config never needs a second edit. It watches `generation`, which
// emotefont bumps on every build while writing the font to a fresh font-<N> folder: a new
// font_dirs entry is what makes wezterm re-read fonts, so new emotes show up live.
const shim = (dir: string) => `-- Written by the twitch-emotes Claude Code mod on every session start. Edits do not survive.
local wezterm = require 'wezterm'
local dir = '${dir}'
return function(config)
  wezterm.add_to_config_reload_watch_list(dir .. '/generation')
  local f = io.open(dir .. '/generation')
  local gen = f and f:read('l') or '0'
  if f then f:close() end
  local dirs = config.font_dirs or {}
  table.insert(dirs, dir .. '/font-' .. gen)
  config.font_dirs = dirs
  -- config.font is a plain table of fallbacks; ours goes last so it only catches the emote codepoints
  local font = config.font or wezterm.font('JetBrains Mono')
  table.insert(font.font, wezterm.font('Twitch Emotes').font[1])
  config.font = font
end
`

const hookLine = (dir: string, config: string) =>
  `-- ${MARK}: Twitch emotes in Claude Code (github.com/translibrius/claude-twitch-mod). Delete these two lines to undo.\n` +
  `do local ok, te = pcall(dofile, '${dir}/wezterm.lua'); if ok then te(${config}) end end\n`

// Module variables die on reload; everything here is re-read from disk, env or the store.
let dir: string | undefined
let pack: Pack | undefined
// Whether this session's instructions have gone through here. An organization's guard can skip the hook
let hasComposed = false
let hasFont: boolean | undefined
let isOn: boolean | undefined
let font: Promise<Font> | undefined
let pngs = new Map<string, string>()
let anims: Promise<Anims> | undefined
let strips = new Map<string, Strip>()

async function dataDir($: EngineInterface): Promise<string> {
  if (dir === undefined) {
    const home = (await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME')) ?? '.'
    dir = ((await $.env.get('TWITCH_EMOTES_DIR')) ?? `${home}/.twitch-emotes`).replaceAll('\\', '/')
  }
  return dir
}

async function loadPack($: EngineInterface): Promise<Pack | undefined> {
  try {
    pack = JSON.parse(await $.fs.read(`${await dataDir($)}/emotes.json`)) as Pack
  } catch {
    pack = undefined
  }
  return pack
}

async function switchedOn($: EngineInterface): Promise<boolean> {
  isOn ??= ((await $.store.get('isOn')) ?? true) === true
  return isOn
}

async function tone($: EngineInterface): Promise<Tone> {
  const stored = await $.store.get('tone')
  return isTone(stored) ? stored : 'chat'
}

async function zedReady($: EngineInterface): Promise<boolean> {
  try {
    await $.fs.read(`${await dataDir($)}/zed.json`)
    return true
  } catch {
    return false
  }
}

/** On, and in a terminal that can draw the font. */
async function enabled($: EngineInterface): Promise<boolean> {
  // wezterm draws the CBDT font, Zed its own COLR build (tool/zedfont.py). Elsewhere it could be tofu
  const term = await $.env.get('TERM_PROGRAM')
  hasFont ??= term === 'WezTerm' || (term === 'zed' && (await zedReady($))) || (await $.store.get('anyTerminal')) === true
  return (await switchedOn($)) && hasFont
}

async function openFont($: EngineInterface): Promise<Font> {
  const d = await dataDir($)
  const path = `${d}/font-${(await $.fs.read(`${d}/generation`)).trim()}/TwitchEmotes.ttf`
  const bytes = async (offset: number, length: number) =>
    Uint8Array.from(atob((await $.fs.read(path, { as: 'bytes', offset, length })).base64), c => c.charCodeAt(0))
  const head = await bytes(0, 1024)
  const cblc = findTable(head, 'CBLC')
  return { path, images: findTable(head, 'CBDT').offset, find: strikeLookup(await bytes(cblc.offset, cblc.length)) }
}

/** The emote's PNG as base64, read out of the font (5 MB, so only the few KB asked for). */
async function loadPng($: EngineInterface, name: string, glyph: string): Promise<void> {
  const cache = pngs
  if (cache.has(name)) return
  try {
    const { path, images, find } = await (font ??= openFont($))
    const at = find(glyph)
    if (at === undefined) throw new Error('font older than emotes.json')
    const { base64 } = await $.fs.read(path, { as: 'bytes', offset: images + at.offset, length: at.length })
    if (base64.startsWith('iVBORw0KGg')) cache.set(name, base64) // the PNG signature
  } catch {
    // Another session may have added an emote and deleted this font: look again on the next draw
    font = undefined
  }
}

/** The emote's film strip, if it is an animated one. Without it the still picture is drawn. */
async function loadStrip($: EngineInterface, name: string): Promise<void> {
  const cache = strips
  if (cache.has(name)) return
  try {
    const d = await dataDir($)
    const [offset, length, frames, ms] = (await (anims ??= $.fs.read(`${d}/anim.json`).then(text => JSON.parse(text) as Anims)))[name] ?? []
    if (offset === undefined || length === undefined || frames === undefined || ms === undefined) return
    const { base64 } = await $.fs.read(`${d}/anim.bin`, { as: 'bytes', offset, length })
    cache.set(name, { webp: base64, frames, ms })
  } catch {
    // No animations here (an older pack, or the terminal only): stills are fine
  }
}

/** First run: pull the prebuilt font pack. $.fs only writes text, so curl does the binary. */
async function downloadPack($: EngineInterface): Promise<string | undefined> {
  const failed = await download($, [
    ['TwitchEmotes.ttf', 'font-1/TwitchEmotes.ttf'],
    ['registry.json', 'registry.json'],
    ['emotes.json', 'emotes.json'],
  ])
  // Last, so a wezterm already watching it reloads onto a font that is there
  if (failed === undefined) await $.fs.write(`${await dataDir($)}/generation`, '1')
  return failed
}

/** Only the desktop app plays them, so only it fetches them. The index goes last: it is what says they are there. */
async function downloadAnims($: EngineInterface): Promise<void> {
  try {
    await $.fs.read(`${await dataDir($)}/anim.json`)
    return
  } catch {
    // not here yet
  }
  if ((await download($, [['anim.bin', 'anim.bin'], ['anim.json', 'anim.json']])) !== undefined) return
  anims = undefined
  strips = new Map()
  $.ui.invalidate('ui.render')
}

async function download($: EngineInterface, files: readonly (readonly [string, string])[]): Promise<string | undefined> {
  const d = await dataDir($)
  for (const [file, to] of files) {
    try {
      const got = await $.process.run(['curl', '-fsSL', '--create-dirs', '-o', `${d}/${to}`, `${PACK}/${file}`], { timeoutMs: 120_000 })
      if (got.exitCode !== 0) return `could not download ${file}: ${got.stderr.trim()}`
    } catch (error) {
      return `could not run curl: ${String(error)}`
    }
  }
  return undefined
}

async function wezConfig($: EngineInterface): Promise<{ path: string; text: string } | undefined> {
  const path = await $.env.get('WEZTERM_CONFIG_FILE')
  if (path === undefined) return undefined
  try {
    return { path, text: await $.fs.read(path) }
  } catch {
    return undefined
  }
}

async function setup($: EngineInterface): Promise<string> {
  if ((await $.env.get('TERM_PROGRAM')) === 'zed') return await zedSync($, true)
  const d = await dataDir($)
  const manual = `Add this to your wezterm config, just before it returns:\n\n${hookLine(d, 'config')}`
  const cfg = await wezConfig($)
  if (cfg === undefined) return `Could not find your wezterm config (WEZTERM_CONFIG_FILE is not set: is this wezterm?).\n${manual}`
  if (cfg.text.includes(MARK)) return `Already set up in ${cfg.path}.`
  const returns = [...cfg.text.matchAll(/^[ \t]*return[ \t]+([A-Za-z_]\w*)[ \t]*;?[ \t]*$/gm)]
  const last = returns.at(-1)
  if (last === undefined) return `${cfg.path} does not end in a plain \`return config\`, so I am not touching it.\n${manual}`
  const eol = cfg.text.includes('\r\n') ? '\r\n' : '\n'
  const patched = cfg.text.slice(0, last.index) + hookLine(d, last[1]!).replaceAll('\n', eol) + cfg.text.slice(last.index)
  // A dotfiles symlink must stay a symlink: write to what it points at
  const real = (await $.fs.stat(cfg.path, { resolve: true })).realPath ?? cfg.path
  await $.fs.write(`${real}.twitch-emotes.bak`, cfg.text)
  await $.fs.write(real, patched)
  return `Added two lines to ${real} (backup beside it, .twitch-emotes.bak). wezterm reloads by itself: try saying KEKW.`
}

/** Runs tool/<script> with whichever Python has fonttools. */
async function runTool($: EngineInterface, script: string, args: readonly string[]): Promise<{ ok: boolean; said: string }> {
  const d = await dataDir($)
  const tool = `${$.plugin.root}/tool/${script}`.replaceAll('\\', '/')
  let said = ''
  for (const runner of [['uv', 'run', '--quiet', '--script'], ['python'], ['python3']]) {
    try {
      const got = await $.process.run([...runner, tool, ...args], { timeoutMs: 300_000, env: { TWITCH_EMOTES_DIR: d } })
      said = (got.stdout + got.stderr).trim()
      // Missing imports: maybe the next runner has them. Anything else is the real answer
      if (got.exitCode !== 0 && said.includes('needs fonttools')) continue
      return { ok: got.exitCode === 0, said }
    } catch {
      // that runner is not installed
    }
  }
  return { ok: false, said: said || 'Building the font needs Python: install uv (https://docs.astral.sh/uv), or Python with `pip install fonttools pillow`.' }
}

/** `add NAME|LINK [URL] [@FRAME]` or `channel LOGIN`: both build a new font, so everything read from the old one goes. */
async function growPack($: EngineInterface, args: readonly string[]): Promise<string> {
  const { ok, said } = await runTool($, 'emotefont.py', args)
  if (ok) {
    font = undefined
    pngs = new Map()
    anims = undefined
    strips = new Map()
    await loadPack($)
    $.ui.invalidate('ui.render')
  }
  return said
}

/** Zed can't draw the CBDT font: (re)build its COLR twin when Zed's font size, DPI or the pack changed. */
async function zedSync($: EngineInterface, setup = false): Promise<string> {
  const { said } = await runTool($, 'zedfont.py', setup ? ['--setup'] : ['--quiet'])
  hasFont = undefined
  $.ui.invalidate('ui.render')
  return said
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'emotes',
      description: 'Twitch emotes: setup, on/off, list, add NAME [URL], channel NAME, tone chat/light/off, prompt N',
      argumentHint: '[setup|on|off|list|add NAME|channel NAME|tone chat,light,off|prompt N|any-terminal on|off]',
    })
    // Not deferred: a tool the model has to go searching for is a tool it never calls
    await $.tool.register({
      name: 'add_emote',
      description:
        'Adds a Twitch emote to the terminal emote font, so that its name written as a standalone word draws as the emote from then on. ' +
        'Use it when the user asks for an emote the font lacks, or to add one you are about to use. ' +
        '`name` is looked up on 7TV and must match exactly, case included (catJAM, not catjam). ' +
        'Pass `url` (png, gif or webp) to use a specific image under that name instead.',
      inputSchema: {
        type: 'object',
        properties: { name: { type: 'string' }, url: { type: 'string' } },
        required: ['name'],
      },
      isDeferred: false,
    })
    const d = await dataDir($)
    await $.fs.write(`${d}/wezterm.lua`, shim(d))
    if ((await loadPack($)) === undefined) {
      const failed = await downloadPack($)
      if (failed !== undefined) $.ui.log(failed)
      else await loadPack($)
    }
    const term = await $.env.get('TERM_PROGRAM')
    if (term === 'WezTerm') {
      const cfg = await wezConfig($)
      if (cfg !== undefined && !cfg.text.includes(MARK)) $.ui.log('one step left: run /emotes setup (adds two lines to your wezterm config)')
    }
    // Not awaited, it is 6 MB. Stills until it lands
    if (pack !== undefined && (await $.env.get('CLAUDE_CODE_ENTRYPOINT')) === 'claude-desktop') void downloadAnims($).catch(() => {})
    // Not awaited: a first build takes ~15s and the session shouldn't sit on it
    if (term === 'zed' && pack !== undefined) {
      void zedSync($).then(said => { if (said) $.ui.log(said) }).catch(() => {})
    }
    return next(e)
  })

  on('tool.call', { tool: 'mcp__twitch-emotes__add_emote' }, async ($, e) => {
    const { name, url } = e as unknown as { name?: unknown; url?: unknown }
    // These land in an argv: keep anything that could read as a flag or a second argument out
    if (typeof name !== 'string' || name === '' || name.length > 40 || name.startsWith('-') || name.startsWith('@') || name.split(/\s/).length > 1) {
      return { result: 'name must be one word, the emote name exactly as spelled on 7TV', isError: true }
    }
    if (url !== undefined && (typeof url !== 'string' || !(url.startsWith('https://') || url.startsWith('http://')) || url.split(/\s/).length > 1)) {
      return { result: 'url must be a single http(s) URL', isError: true }
    }
    return { result: await growPack($, url === undefined ? ['add', name] : ['add', name, url]) }
  })

  on('command.run', { command: 'emotes' }, async ($, e) => {
    const [verb = '', ...rest] = e.args.trim().split(/\s+/)
    switch (verb) {
      case 'setup':
        return { text: await setup($) }
      case 'add':
        if (rest.length === 0) return { text: 'Usage: /emotes add NAME [URL] [@FRAME]   (NAME as it is spelled on 7TV, case and all, or its 7tv.app link)' }
        return { text: await growPack($, ['add', ...rest]) }
      case 'channel':
        // It lands in an argv: letters, digits, _ and what a twitch.tv link is made of
        if (rest.length !== 1 || !/^[\w@][\w@:/.]*$/.test(rest[0]!)) return { text: 'Usage: /emotes channel NAME   (a Twitch channel: adds its 7TV, BTTV and FFZ emotes, takes about a minute)' }
        return { text: await growPack($, ['channel', rest[0]!]) }
      case 'list': {
        const names = Object.keys((await loadPack($))?.glyphs ?? {})
        return { text: `${names.length} emotes: ${names.join(' ')}` }
      }
      case 'prompt': {
        const n = Number(rest[0])
        if (!Number.isInteger(n) || n < 0) return { text: `Claude is told about the first ${(await $.store.get('promptEmotes')) ?? PROMPT_EMOTES} emotes. /emotes prompt N changes that, 0 tells it nothing.` }
        await $.store.set('promptEmotes', n)
        return { text: `Claude will be told about ${n} emotes from the next session on.` }
      }
      case 'tone': {
        const wanted = rest[0]
        if (!isTone(wanted)) {
          return {
            text: `Tone is ${await tone($)}. /emotes tone chat: Claude talks like Twitch chat. light: its normal voice, an emote now and then. off: only when you or your own instructions ask for it.`,
          }
        }
        await $.store.set('tone', wanted)
        // prompt.compose runs for every prompt the engine sends, and its answer is not one the engine keeps
        return {
          text:
            `Tone is ${wanted}, from your next message on.` +
            (hasComposed ? '' : ' No change? On Team and Enterprise logins, and on machines an organization manages, Claude Code keeps mods out of its instructions. Ask for the tone in your own CLAUDE.md there.'),
        }
      }
      case 'any-terminal':
        hasFont = undefined
        await $.store.set('anyTerminal', rest[0] !== 'off')
        $.ui.invalidate('ui.render')
        return { text: rest[0] !== 'off' ? 'Swapping emotes in every terminal. Yours needs the font as a fallback, or you get boxes.' : 'Back to wezterm and Zed only.' }
      case 'on':
      case 'off':
      case '':
        await enabled($)
        isOn = verb === '' ? !isOn : verb === 'on'
        await $.store.set('isOn', isOn)
        $.ui.invalidate('ui.render')
        return { text: `Twitch emotes ${isOn ? 'on' : 'off'}.` }
      default:
        return { text: 'Usage: /emotes [setup | on | off | list | add NAME [URL] | channel NAME | tone chat|light|off | prompt N | any-terminal on|off]' }
    }
  })

  on('prompt.compose', async ($, e, next) => {
    hasComposed = true
    const composed = await next(e)
    const inTerminal = await enabled($)
    // The app may not have attached yet when the first prompt is composed, hence the env var
    const inApp = (await switchedOn($)) && (e.surfaces.includes('desktop') || (await $.env.get('CLAUDE_CODE_ENTRYPOINT')) === 'claude-desktop')
    if (!inTerminal && !inApp) return composed
    const stored = await $.store.get('promptEmotes')
    const n = typeof stored === 'number' ? stored : PROMPT_EMOTES
    const names = Object.keys((pack ?? (await loadPack($)))?.glyphs ?? {}).slice(0, n)
    if (names.length === 0) return composed
    const text =
      (inTerminal
        ? 'This terminal draws Twitch emotes as inline images: an emote name written as its own word, ' +
          'spelled and cased exactly, outside of code, shows as the emote. '
        : 'This app draws Twitch emotes as images: an emote name spelled and cased exactly, as the last word ' +
          'of a plain paragraph with no punctuation after it, shows as the emote. Mid-sentence, in lists, ' +
          'tables, quotes and headings it stays a plain word. ') +
      TONES[await tone($)] +
      'An emote that is not in the font can be added with the add_emote tool, by its exact 7TV name. ' +
      `The most used ones: ${names.join(' ')}`
    return { sections: [...composed.sections, { id: 'twitch-emotes:emotes', text, scope: 'session' }] }
  })

  on('ui.render', { component: 'AssistantMessage' }, async ($, e, next) => {
    // A summary row carries a mark of the engine's that a tree of our own would lose
    if (e.surface === 'desktop' && e.props.isSummary !== true && (await switchedOn($))) {
      const glyphs = (pack ?? (await loadPack($)))?.glyphs ?? {}
      const wanted = splitBlocks(e.props.text, name => Object.hasOwn(glyphs, name))
      if (wanted === undefined) return next(e)
      await Promise.all([...new Set(wanted.flatMap(b => b.emotes))].flatMap(name => [loadPng($, name, glyphs[name]!), loadStrip($, name)]))
      // Cut again by what loaded, so an emote without a picture stays in the text as its name
      const blocks = splitBlocks(e.props.text, name => pngs.has(name))
      if (blocks === undefined) return next(e)
      return drawBlocks($.ui.resolve(e), blocks, pngs, strips)
    }
    if (e.surface !== 'terminal' || !(await enabled($))) return next(e)
    const p = pack ?? (await loadPack($))
    if (p === undefined) return next(e)
    return next({ ...e, props: { ...e.props, text: emotify(e.props.text, p.glyphs, padFor(p.cells)) } })
  })
}
