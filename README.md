<div align="center">

# Twitch emotes for AI chats

**Your AI writes `KEKW`. You see the emote. Moving.**

![A chatbot reply streaming in, with animated emotes in the text](assets/browser.gif)

ChatGPT · Claude · Gemini · Claude Code

</div>

![Animated emotes from the pack](assets/moving.webp)

The classics, the most used 7TV and FFZ emotes and the Twitch globals: 700+ in total. Free, no account, no tracking.

## Pick your app

| You use | Emotes | Install |
|---|---|---|
| **ChatGPT, Claude or Gemini** in Chrome, Edge or Firefox | animated, anywhere in the text | [Browser extension](#chatgpt-claude-and-gemini-in-the-browser) |
| **Claude Code** in the Claude desktop app | animated, at the end of a paragraph | [Claude Code mod](#claude-code) |
| **Claude Code** in WezTerm or Zed | still, anywhere in the text | [Claude Code mod](#claude-code) + `/emotes setup` |

Something else? [Open an issue](https://github.com/translibrius/claude-twitch-mod/issues) and say which app.

### ChatGPT, Claude and Gemini in the browser

1. Download [**twitch-emotes-browser.zip**](https://github.com/translibrius/claude-twitch-mod/releases/latest/download/twitch-emotes-browser.zip) and unpack it somewhere it can stay.
2. Open `chrome://extensions` or `edge://extensions` and turn on **Developer mode**.
3. **Load unpacked**, pick the unpacked folder, reload your chat tab.
4. A welcome page opens. One button per site copies a prompt and opens that site's custom instructions. Paste it there, and the bot talks like Twitch chat from then on.

Just want a taste? Open a chat, click the extension's icon and **Try it in this chat**. It puts the prompt in the message box, you send it.

**Firefox** (140 or newer) for now only takes it as a temporary add-on, gone after a restart: open `about:debugging#/runtime/this-firefox`, **Load Temporary Add-on**, pick `manifest.json` in the unpacked folder. Installing it for good needs a copy signed by Mozilla, which doesn't exist yet.

**Your own emotes:** click the icon, type a Twitch channel and hit **Add channel**. That brings in its 7TV, BTTV and FFZ emotes, no login. For a single one, paste its 7TV link or name and hit **Add one emote**. Then copy the prompt again.

Then ask it to say `Pepega Clap`. It is new: if a site shows plain names, please open an issue. More in [`browser/`](browser).

### Claude Code

```
/plugin install twitch-emotes --marketplace translibrius/claude-twitch-mod
```

**Desktop app:** done, that was it. The first session downloads the emotes (11 MB) to `~/.twitch-emotes`.

**[WezTerm](https://wezterm.org):** run `/emotes setup` once. It adds two lines to your wezterm config so it uses the emote font as a fallback, and keeps a backup next to it. WezTerm reloads by itself.

**[Zed](https://zed.dev)'s terminal:** the first session inside Zed's terminal builds a Zed copy of the font (about 15 s, needs [uv](https://docs.astral.sh/uv) or Python with `fonttools pillow`) and installs it for your user. `/emotes setup` adds `"terminal": { "font_fallbacks": ["Twitch Emotes COLR"] }` to Zed's settings. Restart Zed once and they draw. Without Claude Code: `uv run tool/zedfont.py --setup`.

Claude now talks like Twitch chat in casual replies, never in code, commits or files. Too much? `/emotes tone light` keeps its normal voice with an emote now and then, `/emotes tone off` waits until you ask for it.

On a Team or Enterprise login, or a machine your organization manages, Claude Code keeps mods out of Claude's instructions. The emotes still draw there, but Claude isn't told about them or the tone: ask for it in your own `CLAUDE.md`.

![A Claude Code session in a terminal replying with emotes, then toggling them off and on](assets/demo.gif)

If this made you exhale through your nose, a star helps other people find it.

## Commands in Claude Code

| Command | What it does |
|---|---|
| `/emotes setup` | Hook the font into your wezterm config, or Zed's settings when run in Zed (once) |
| `/emotes` | Toggle rendering on and off |
| `/emotes tone chat` | How Claude talks: `chat` (default), `light` or `off` |
| `/emotes list` | Every emote name the font has |
| `/emotes add NAME` | Add an emote by its exact 7TV name or its 7tv.app link. Shows up live, no restart |
| `/emotes channel NAME` | Add a Twitch channel's 7TV, BTTV and FFZ emotes (about half a minute for 600) |
| `/emotes add NAME URL` | Add any image (png, gif, webp) under a name you pick |
| `/emotes prompt N` | How many emote names Claude is told about (default 150, 0 for none) |
| `/emotes any-terminal on` | Swap emotes outside WezTerm too (see below) |

Claude can add emotes by itself too: ask it for one the font lacks ("add peepoGiggles") and it calls the mod's `add_emote` tool.

`/emotes add` and `/emotes channel` build the font on your machine, so they need [uv](https://docs.astral.sh/uv) or Python with `pip install fonttools pillow`. Everything else needs nothing.

## How it works in Claude Code

Terminals can't reliably show inline images from inside a TUI (and on Windows, ConPTY eats the escape codes). Every terminal can draw a font, though.

- `tool/emotefont.py` packs emotes into a color bitmap font, `Twitch Emotes`, one glyph per emote in a private-use Unicode range (U+100000 and up).
- The mod swaps emote names for those glyphs when a reply is drawn. Only the drawing changes: the transcript, and what Claude reads back, stay plain text.
- The desktop app gets pictures instead of glyphs: the mod reads the same PNGs back out of the font file.
- Animated emotes are a film strip there: all frames side by side in one WebP, inside an SVG whose CSS slides it along a frame at a time.
- Names are only swapped when they stand alone as a word with exact casing. Code blocks, `inline code`, `Pogchamp` and `D:\paths` are left alone.
- Claude gets a short note listing the most used emote names, so it knows what it can use. `/emotes tone` sets how much it uses them.

## Limits in Claude Code

- **Desktop app: end of a paragraph only.** The app can't put a picture inside a sentence, so there an emote is drawn when it is the last thing in a plain paragraph. Mid-sentence, in lists, tables, quotes and headings, in messages with raw HTML or `[x]: url` link definitions, or with punctuation after it, it stays a plain name. VS Code and the phone apps always show names.
- **Static in a terminal.** Animated emotes show one frame. Fonts don't animate.
- **About three heavy animations per message** in the desktop app, which caps how much one message may draw. The rest of that message's emotes are stills. Long loops run at a lower frame rate to stay small.
- **One text row tall**, three cells wide. Chat-sized, not billboard-sized.
- **In a terminal: WezTerm and Zed (Windows).** Zed only draws COLR color glyphs, so it gets its own build: each emote as solid-color layers, one square per device pixel, sized to fill one terminal row. That build is tied to Zed's terminal font size, line height and display scale; the mod rebuilds it when those change (restart Zed after). Zed on Linux/macOS gets the same build, untested. Other terminals may work with the font set as a fallback and `/emotes any-terminal on`; reports welcome.
- An emote named like an ordinary word would hijack that word, so the bulk and channel imports skip names that are plain English (`Sure`, `WHAT`) and all-lowercase ones. Add one back with `/emotes add`, or block one by putting its name in `~/.twitch-emotes/block.txt`.

## Build your own pack

```
uv run tool/emotefont.py build --top 3000 --ffz 500
```

Curated emotes live in [`tool/core.txt`](tool/core.txt) (`Name URL [@frame]`), and win over the bulk lists. Codepoints are append-only, so rebuilding never reshuffles what an old transcript shows.

## Uninstall

Browser: remove it on the extensions page. Claude Code: `/plugin uninstall twitch-emotes`, delete the two `twitch-emotes` lines from your wezterm config, delete `~/.twitch-emotes`.

## Credits

Emotes belong to their creators and are served by [7TV](https://7tv.app), [BetterTTV](https://betterttv.com), [FrankerFaceZ](https://www.frankerfacez.com) and Twitch. This project is not affiliated with any of them, or with Anthropic, OpenAI or Google. If one of yours is in the pack and you want it out, open an issue and it is gone.

Code is MIT.
