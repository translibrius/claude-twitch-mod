# Browser extension

Draws Twitch emotes in ChatGPT, Claude and Gemini replies. Install steps are in the [main README](../README.md#chatgpt-claude-and-gemini-in-the-browser).

723 emotes, bundled in the release zip, plus any you add. No account, no tracking. It makes no network requests until you add emotes of your own, see [Privacy](#privacy).

## Your own emotes

Click the icon, type a Twitch channel, **Add channel**: its 7TV, BTTV and FFZ emotes work at once, in open tabs too. Or paste a 7TV link or exact name and **Add one emote**. ↻ fetches a channel's current set, ✕ removes it. Copy the prompt again afterwards.

Yours win over a bundled emote with the same name, the latest added over older ones. Emotes that 7TV flags (sexual, offensive, rapid flashing) or has not approved are left out of channels; BTTV and FFZ have no such flags.

## The prompt

The extension can't make a bot talk like Twitch chat, only you can tell it to. The welcome page (also behind **show me where** in the popup) copies the prompt and opens the site's settings. **Try it in this chat** types it into an empty message box, visibly, and never sends it. If that fails or there is a draft, it copies instead.

## What gets drawn

- Exact casing, as its own word. Punctuation around it is fine: `(KEKW)`, `Pog!`. `Pogchamp` and `D:\games` stay text.
- Only in the bot's messages. Never in code, inputs or your own messages.
- Names that are also words (`Classic`, `Aware`, `Kappa`, `D:` ...) only as the last word of a paragraph without punctuation, or next to another emote. "Classic cars" stays text.
- Emotes you add whose name could be a word (`ok`, `Sure`, `WHAT`) only as the last word of a paragraph. That is every name without a capital in the middle, unless it is in the bundled pack.
- Copying gives the names back.

## How it works

- `ext/content.js` never removes, wraps or replaces a text node of the site. React holds on to those and crashes if they vanish. The site's node keeps the text after the last emote, our nodes go in front of it. The comment at the top of the file has the details.
- **Site redesigned, emotes gone?** Fix its line in `ext/sites.js`. Selectors and settings links live there.
- **Why the images are bundled:** Gemini's CSP only allows images from Google's own hosts, so the 7TV/BTTV/FFZ/Twitch CDNs may be blocked there, and the CDNs would see your IP address and which emotes you load. Cost: an 18 MB extension.
- The page can see the images in its own DOM, so a site can tell you use this.
- Emotes you add are stored as names and URLs. `ext/background.js` fetches a picture the first time it is drawn, caches it, and hands the page a `data:` URL, which all three CSPs allow.
- Permissions: the three chat sites, `storage` for the switch and your list, and `cdn.betterttv.net`, the one emote host that sends no CORS headers.

## Privacy

Nothing about the page or the chat is sent anywhere. Adding or refreshing emotes asks:

- `api.frankerfacez.com`: the channel name. If FFZ does not know it, `api.ivr.fi` too, to look up the channel's Twitch id.
- `7tv.io` and `api.betterttv.net`: the channel's Twitch id, or for a single emote `7tv.io` its name or id.

After that the emote's host (`cdn.7tv.app`, `cdn.betterttv.net` or `cdn.frankerfacez.com`) is asked for its picture the first time it is drawn, so it sees your IP address and which emote. Bundled emotes never cause a request.

## Develop

```
uv run tools/pack.py      # first: fetches the emotes into ext/emotes, which git ignores
npm install
npm test                  # matching rules, plus the real extension in a throwaway Chromium and Firefox on imitated sites
node test/live-import.js   # imports real channels from the real APIs (--firefox for that one)
npx web-ext lint -s ext    # Mozilla's checks. It warns about the service worker key, which is Chrome's
node test/live.js         # real pages, signed out: is a reply element drawn under the real headers?
node tools/record.mjs out  # frames for the demo gif
```

`pack.py` reads `~/.twitch-emotes/registry.json`, which the Claude Code mod downloads or builds. Load `ext` with **Load unpacked** to run it from here.

The browser tests use Playwright's Chromium if it is installed, else Chrome or Edge. `BROWSER=<exe>` picks one.

The Firefox tests run if Firefox is installed. `FIREFOX=<exe>` picks one.

## Firefox

The same folder runs in both: Chrome takes `background.service_worker` from the manifest, Firefox `background.scripts`. Release Firefox only keeps add-ons signed by Mozilla. To get a signed file without a store listing: make an account on [addons.mozilla.org](https://addons.mozilla.org/developers/), upload the zip as **On your own** (or `npx web-ext sign --channel unlisted` with that account's API keys), and put the signed `.xpi` on the release page. Until then it is a temporary add-on, gone after a restart.
