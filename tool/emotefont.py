#!/usr/bin/env python3
# /// script
# requires-python = ">=3.9"
# dependencies = ["fonttools>=4.40", "pillow>=10"]
# ///
"""emotefont: builds a color bitmap font out of Twitch emotes, plus the name -> glyph map.

  emotefont.py build [--top N] [--ffz N]   fetch core.txt + the most used 7TV / FFZ emotes, build
  emotefont.py add NAME [URL] [@FRAME]     add one emote (looked up on 7TV by name unless URL given)
  emotefont.py add https://7tv.app/emotes/ID   the same, by its 7TV page
  emotefont.py channel LOGIN               add a Twitch channel's 7TV, BTTV and FFZ emotes
  emotefont.py list                        names the font has
  emotefont.py anim                        pack the animations the desktop app plays (build and add do it too)

A terminal can't inline images everywhere (ConPTY eats the escapes), but every terminal can
draw a font. So each emote is a glyph in Supplementary PUA-B (U+100000 + registry index).
Plane 15 is out: Nerd Fonts park Material Design icons at U+F0001 and up.

Font layout copies NotoColorEmoji: CBDT/CBLC with PNG strikes and NO glyf table. On purpose:
FreeType only loads a bitmap strike from a *scalable* font at an exact ppem match, while a
bitmap-only font makes the terminal pick the strike and scale it to the cell itself.

Everything lands in ~/.twitch-emotes (or $TWITCH_EMOTES_DIR):
  font-<N>/TwitchEmotes.ttf   the font; a new folder per build, see publish_font
  generation              the current N. wezterm.lua (written by the mod) watches it
  emotes.json             what the Claude Code mod reads
  registry.json           index -> emote. Append-only, so codepoints never move
  block.txt               names you never want swapped, one per line
  anim.bin, anim.json     film strips of the animated emotes, see make_strip
"""
import argparse, hashlib, io, json, math, os, re, sys, urllib.error, urllib.parse, urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

HERE = Path(__file__).parent
FIRST_CP = 0x100000
PX = 64  # strike size. Drawn ~22px tall at 13pt, so 64 still covers a 2x HiDPI row
# Baseline split of the PX square, same proportion as Noto (950/-250)
ASC = round(PX * 0.79)
DESC = PX - ASC
UPM = 1024
UA = {"User-Agent": "Mozilla/5.0 emotefont (+https://github.com/translibrius/claude-twitch-mod)"}

# Names that pass the dictionary check but still show up in caps in normal dev talk
STOP = set("""OK NO YES NOT MUST TODO NOTE FIXME WARNING ERROR DONE FAIL PASS TRUE FALSE NULL NONE INFO
DEBUG JSON HTTP HTTPS API URL README WHY HOW WHO WHAT HELP STOP WAIT ONLY NEVER ALWAYS IMPORTANT
CPU GPU RAM SSD USB SQL HTML CSS XML YAML TOML UTF ASCII SDK CLI GUI IDE EOF LGTM WIP TLDR FYI
ASAP AKA IIRC IMO IMHO BTW LOL GG WTF OMG HMM HMMM ADHD""".split())

WORDLISTS = {  # filename -> url. Fetched once; only used to keep plain English out of the font
    "words-common.txt": "https://raw.githubusercontent.com/first20hours/google-10000-english/master/google-10000-english.txt",
    "words-all.txt": "https://raw.githubusercontent.com/dwyl/english-words/master/words_alpha.txt",
}


def http(url, data=None):
    headers = dict(UA)
    if data is not None:
        headers["content-type"] = "application/json"
        data = json.dumps(data).encode()
    return urllib.request.urlopen(urllib.request.Request(url, data, headers), timeout=30).read()


def seventv(query, variables):
    out = json.loads(http("https://7tv.io/v3/gql", {"query": query, "variables": variables}))
    if out.get("errors"):
        raise RuntimeError(out["errors"][0]["message"])
    return out["data"]["emotes"]["items"]


def seventv_url(item):
    # Animated ones only come as webp/gif/avif; Pillow reads the webp and we pick a frame
    return f"https:{item['host']['url']}/2x.{'webp' if item['animated'] else 'png'}"


def top_7tv(n):
    q = "query($p:Int!){emotes(query:\"\",limit:100,page:$p,filter:{category:TOP}){items{name animated host{url}}}}"
    out = []
    for page in range(1, math.ceil(n / 100) + 1):
        out += [(i["name"], seventv_url(i)) for i in seventv(q, {"p": page})]
    return out[:n]


def top_ffz(n):
    out = []
    for page in range(1, math.ceil(n / 200) + 1):
        data = json.loads(http(f"https://api.frankerfacez.com/v1/emotes?sort=count-desc&per_page=200&page={page}"))
        out += [(e["name"], e["urls"].get("2") or e["urls"]["1"]) for e in data["emoticons"]]
    return out[:n]


def find_7tv(name):
    q = ("query($q:String!){emotes(query:$q,limit:20,page:1,sort:{value:\"popularity\",order:DESCENDING},"
         "filter:{exact_match:true,case_sensitive:true}){items{name animated host{url}}}}")
    for item in seventv(q, {"q": name}):
        if item["name"] == name:
            return seventv_url(item)
    return None


SEVENTV_ID = r"[0-9A-HJKMNP-TV-Z]{26}|[0-9a-f]{24}"
# Sexual, rapid flashing, edgy, not allowed on Twitch (SevenTV/Common type.emote.go)
SEVENTV_FLAGGED = 1 << 16 | 1 << 17 | 1 << 18 | 1 << 24


def ask(url):
    """JSON, or None for a 404."""
    try:
        return json.loads(http(url))
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return None
        raise


def emote_7tv(link):
    """(name, url) of a 7tv.app/emotes/<id> link, None if it is not one."""
    m = re.fullmatch(rf"(?:https?://)?(?:www\.|old\.)?7tv\.app/emotes/({SEVENTV_ID})/?(?:[?#].*)?", link)
    if not m:
        return None
    e = ask(f"https://7tv.io/v3/emotes/{m[1]}")
    if not e or not re.fullmatch(r"\S{1,100}", str(e.get("name"))):
        sys.exit("7TV has no emote at that link")
    return e["name"], f"https://cdn.7tv.app/emote/{m[1]}/2x.webp"


def channel_emotes(login):
    """(display name, [(name, url)], how many were flagged, [services that did not answer]).

    URLs are built from checked ids, never taken from the answers.
    """
    down, emotes, flagged = [], {}, 0

    def service(name, url):
        try:
            return ask(url) or {}
        except (OSError, ValueError):  # URLError and timeouts are OSErrors, broken JSON a ValueError
            down.append(name)
            return {}

    def take(name, url, ok=True):
        nonlocal flagged
        if not ok:
            flagged += 1
        elif isinstance(name, str):
            emotes.setdefault(name, url)

    # 7TV and BTTV only know the numeric Twitch id. FFZ has it for channels it knows
    room = service("FFZ", f"https://api.frankerfacez.com/v1/room/{login}")
    twitch, title = (room.get("room") or {}).get("twitch_id"), (room.get("room") or {}).get("display_name")
    if not isinstance(twitch, int):
        try:
            users = ask(f"https://api.ivr.fi/v2/twitch/user?login={login}")
        except (OSError, ValueError) as e:
            sys.exit(f"could not look up the channel ({e}). Offline?")
        if not users:
            sys.exit(f"there is no Twitch channel called {login}")
        twitch, title = int(users[0]["id"]), users[0].get("displayName")

    user = service("7TV", f"https://7tv.io/v3/users/twitch/{twitch}")
    for e in (user.get("emote_set") or {}).get("emotes") or []:
        data = e.get("data") or {}
        if re.fullmatch(SEVENTV_ID, str(e.get("id"))):
            # Unlisted means 7TV's moderators did not approve it
            take(e.get("name"), f"https://cdn.7tv.app/emote/{e['id']}/2x.webp",
                 not data.get("flags", 0) & SEVENTV_FLAGGED and data.get("listed") is not False)
    user = service("BTTV", f"https://api.betterttv.net/3/cached/users/twitch/{twitch}")
    for e in (user.get("channelEmotes") or []) + (user.get("sharedEmotes") or []):
        if re.fullmatch(r"[0-9a-f]{24}", str(e.get("id"))):
            take(e.get("code"), f"https://cdn.betterttv.net/emote/{e['id']}/2x.webp")
    for s in (room.get("sets") or {}).values():
        for e in s.get("emoticons") or []:
            if isinstance(e.get("id"), int):
                size = 2 if "2" in (e.get("urls") or {}) else 1
                take(e.get("name"), f"https://cdn.frankerfacez.com/emote/{e['id']}/{'animated/' if e.get('animated') else ''}{size}",
                     not e.get("hidden") and not e.get("modifier"))
    return title or login, list(emotes.items()), flagged, down


def read_list(path):
    """Lines of `Name URL-or-path [@frame]`."""
    out = []
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.split("#", 1)[0].strip()
        if not line:
            continue
        name, src, *frame = line.split()
        if not src.startswith(("http://", "https://")):
            src = str((path.parent / src).resolve())
        out.append((name, src, int(frame[0].lstrip("@")) if frame else None))
    return out


class Words:
    """Is this emote name also just a word? Then swapping it would eat normal prose."""

    def __init__(self, data):
        self.sets = {}
        for fname, url in WORDLISTS.items():
            path = data / fname
            if not path.exists():
                try:
                    path.write_bytes(http(url))
                except Exception as e:
                    print(f"warning: no {fname} ({e}); plain-word filter is weaker", file=sys.stderr)
                    path = None
            self.sets[fname] = set(path.read_text(encoding="utf-8").split()) if path else set()

    def looks_like_emote(self, name):
        if not re.fullmatch(r"[A-Za-z0-9]{3,25}", name) or name.isdigit() or name.upper() in STOP:
            return False
        low = name.lower()
        if name == low:
            # All lowercase reads as a word whether or not a dictionary knows it ("bitrate", "hmm", "mybad")
            return False
        if name == low.capitalize():
            # Reads as a word that starts a sentence, so any dictionary hit kills it ("Classic", "Sure")
            return low not in self.sets["words-all.txt"] and low not in self.sets["words-common.txt"]
        if name.isupper():
            # Shouting. Only common words are a real risk ("WHAT", "NICE"), "KEKW" is not
            return low not in self.sets["words-common.txt"]
        return True  # monkaS, catJAM: nobody types that by accident


def strike_key(src, frame):
    return hashlib.sha1(f"{PX}|{src}|{frame}".encode()).hexdigest()[:20]


def make_strike(src, frame):
    """One frame, margins cropped, fit into a transparent PX*PX square."""
    raw = http(src) if src.startswith(("http://", "https://")) else Path(src).read_bytes()
    img = Image.open(io.BytesIO(raw))
    # Plenty of animated emotes fade in from nothing, so default to the first frame with something on it
    for k in [frame] if frame is not None else range(min(getattr(img, "n_frames", 1), 60)):
        img.seek(k)
        im = img.convert("RGBA")
        if sum(im.getchannel("A").histogram()[128:]) > 0.05 * im.width * im.height:
            break
    # Emotes drawn in a corner of a big empty canvas are ants at 22px otherwise
    im = im.crop(im.getchannel("A").getbbox() or (0, 0, im.width, im.height))
    scale = min(PX / im.width, PX / im.height)
    w, h = max(1, round(im.width * scale)), max(1, round(im.height * scale))
    im = im.resize((w, h), Image.LANCZOS)
    canvas = Image.new("RGBA", (PX, PX), (0, 0, 0, 0))
    canvas.paste(im, ((PX - w) // 2, (PX - h) // 2))
    out = io.BytesIO()
    canvas.save(out, "PNG", optimize=True)
    return out.getvalue()


def load_strikes(data, registry):
    """PNG bytes per registry entry, None where the source is dead. Cached by source."""
    cache = data / "strikes"
    cache.mkdir(exist_ok=True)

    def one(entry):
        path = cache / (strike_key(entry["src"], entry.get("frame")) + ".png")
        if path.exists():
            return path.read_bytes()
        try:
            png = make_strike(entry["src"], entry.get("frame"))
        except Exception as e:
            return f"{type(e).__name__}: {e}"
        path.write_bytes(png)
        return png

    with ThreadPoolExecutor(16) as pool:
        results = list(pool.map(one, registry))
    for entry, r in zip(registry, results):
        if isinstance(r, str):
            print(f"  skipped {entry['name']}: {r}", file=sys.stderr)
    return [r if isinstance(r, bytes) else None for r in results]


STRIP_PX = 44  # drawn at 22 CSS px, so 2x displays stay sharp
STRIP_BYTES = 20_000  # the app allows ~100k characters per message, and base64 adds a third


def make_strip(src):
    """(webp, frames, ms) with every frame side by side, or None for a still emote.

    The mod slides the strip through an SVG window one frame at a time. Frames are sampled evenly
    in time, since CSS steps() all last equally long.
    """
    if not src.startswith(("http://", "https://")):
        raw = Path(src).read_bytes()
    else:
        raw = http(src.replace("_static.png", ".webp") if "cdn.7tv.app" in src else src)
    img = Image.open(io.BytesIO(raw))
    count = getattr(img, "n_frames", 1)
    if count < 2:
        return None
    frames, ends, box, ms = [], [], None, 0
    for k in range(count):
        img.seek(k)
        frame = img.convert("RGBA")
        ms += img.info.get("duration") or 100
        frames.append(frame)
        ends.append(ms)
        b = frame.getchannel("A").getbbox()
        if b:  # one crop for all frames, or the emote would jitter
            box = b if box is None else (min(box[0], b[0]), min(box[1], b[1]), max(box[2], b[2]), max(box[3], b[3]))
    if box is None:
        return None
    scale = STRIP_PX / max(box[2] - box[0], box[3] - box[1])
    w, h = max(1, round((box[2] - box[0]) * scale)), max(1, round((box[3] - box[1]) * scale))
    small = [f.crop(box).resize((w, h), Image.LANCZOS) for f in frames]
    n = max(2, min(round(ms / 1000 * 20), 90))
    while True:
        strip = Image.new("RGBA", (STRIP_PX * n, STRIP_PX), (0, 0, 0, 0))
        for i in range(n):
            k = next(j for j, end in enumerate(ends) if end > i * ms / n)
            strip.paste(small[k], (i * STRIP_PX + (STRIP_PX - w) // 2, (STRIP_PX - h) // 2))
        out = io.BytesIO()
        strip.save(out, "WEBP", quality=70, method=4)
        if out.tell() <= STRIP_BYTES or n <= 8:
            return out.getvalue(), n, ms
        # Too heavy: fewer frames, by about as much as it is over
        n = max(8, min(n - 1, int(n * STRIP_BYTES / out.tell())))


def write_anims(data, entries):
    """Appends strips to anim.bin; anim.json says where each is: name -> [offset, length, frames, ms], [] for a still."""
    index_file, bin_file = data / "anim.json", data / "anim.bin"
    index = json.loads(index_file.read_text(encoding="utf-8")) if index_file.exists() else {}

    def one(entry):
        try:
            return make_strip(entry["src"])
        except Exception as e:
            return f"{type(e).__name__}: {e}"

    with ThreadPoolExecutor(8) as pool, open(bin_file, "ab") as f:
        for entry, got in zip(entries, pool.map(one, entries)):
            if isinstance(got, str):
                print(f"  no animation for {entry['name']}: {got}", file=sys.stderr)
            elif got is None:
                index[entry["name"]] = []
            else:
                strip, frames, ms = got
                index[entry["name"]] = [f.tell(), len(strip), frames, ms]
                f.write(strip)
    index_file.write_text(json.dumps(index), encoding="utf-8")
    print(f"{sum(1 for v in index.values() if v)} animated ({bin_file.stat().st_size / 1048576:.1f} MiB)")


def missing_anims(data, registry):
    index_file = data / "anim.json"
    have = json.loads(index_file.read_text(encoding="utf-8")) if index_file.exists() else {}
    return [e for e in registry if e["name"] not in have]


def build_font(pngs, out_path, bearing):
    glyph_names = [f"e{i:05d}" for i in range(len(pngs))]
    order = [".notdef"] + glyph_names

    fb = FontBuilder(unitsPerEm=UPM, isTTF=True)
    fb.setupGlyphOrder(order)
    fb.setupCharacterMap({FIRST_CP + i: g for i, g in enumerate(glyph_names)})
    fb.setupHorizontalMetrics({g: (UPM, 0) for g in order})
    asc, desc = round(UPM * ASC / PX), -round(UPM * DESC / PX)
    fb.setupHorizontalHeader(ascent=asc, descent=desc)
    fb.setupNameTable({"familyName": "Twitch Emotes", "styleName": "Regular"})
    fb.setupOS2(sTypoAscender=asc, sTypoDescender=desc, usWinAscent=asc, usWinDescent=-desc)
    fb.setupPost()
    font = fb.font

    blank = io.BytesIO()
    Image.new("RGBA", (PX, PX), (0, 0, 0, 0)).save(blank, "PNG")

    cbdt = font["CBDT"] = newTable("CBDT")
    cbdt.version = 3.0
    strike_data = {}
    for g, png in zip(glyph_names, pngs):
        glyph = cbdt_bitmap_format_17(None, font)
        m = glyph.metrics = SmallGlyphMetrics()
        m.height, m.width = PX, PX
        m.BearingX, m.BearingY, m.Advance = bearing, ASC, PX
        # The index subtable wants one unbroken glyph range, so a dead emote keeps its slot, empty
        glyph.imageData = png or blank.getvalue()
        strike_data[g] = glyph
    cbdt.strikeData = [strike_data]

    cblc = font["CBLC"] = newTable("CBLC")
    cblc.version = 3.0
    size = BitmapSizeTable()
    size.colorRef = 0
    size.startGlyphIndex, size.endGlyphIndex = 1, len(glyph_names)
    size.ppemX = size.ppemY = PX
    size.bitDepth = 32
    size.flags = 1  # horizontal metrics
    for attr in ("hori", "vert"):
        lm = SbitLineMetrics()
        lm.ascender, lm.descender, lm.widthMax = ASC, -DESC, PX
        lm.caretSlopeNumerator = lm.caretSlopeDenominator = lm.caretOffset = 0
        lm.minOriginSB = lm.minAdvanceSB = lm.maxBeforeBL = lm.minAfterBL = 0
        lm.pad1 = lm.pad2 = 0
        setattr(size, attr, lm)
    sub = eblc_index_sub_table_1(None, font)
    sub.indexFormat, sub.imageFormat = 1, 17
    sub.firstGlyphIndex, sub.lastGlyphIndex = 1, len(glyph_names)
    sub.names = glyph_names
    strike = Strike()
    strike.bitmapSizeTable = size
    strike.indexSubTables = [sub]
    cblc.strikes = [strike]

    out_path.parent.mkdir(parents=True, exist_ok=True)
    font.save(out_path)


def publish_font(data, pngs, bearing):
    """Every build gets a fresh font-<N> folder and `generation` is bumped to N.

    Two birds: a running terminal keeps the old file mapped (Windows won't let us replace it),
    and wezterm only re-reads fonts when its config really changes. The shim in wezterm.lua
    watches `generation` and points font_dirs at font-<N>, so a bump is a live reload.
    """
    gen_file = data / "generation"
    old = int(gen_file.read_text().strip() or 0) if gen_file.exists() else 0
    gen = old + 1
    out = data / f"font-{gen}" / "TwitchEmotes.ttf"
    build_font(pngs, out, bearing)
    gen_file.write_text(str(gen))
    for stale in data.glob("font-*"):
        if stale.name != f"font-{gen}":
            try:
                for f in stale.iterdir():
                    f.unlink()
                stale.rmdir()
            except OSError:
                pass  # still mapped by a terminal that has not reloaded; next build gets it
    return out


def write_outputs(data, registry, cfg):
    cells = max(3, math.ceil(1 / cfg["cell_aspect"]))
    # The emote is 1 row tall and as wide; center it in the cells the mod pads it to
    bearing = round(PX * (cells * cfg["cell_aspect"] - 1) / 2)
    pngs = load_strikes(data, registry)
    out = publish_font(data, pngs, bearing)

    block_file = data / "block.txt"
    if not block_file.exists():
        block_file.write_text("# Emote names to never swap, one per line\n", encoding="utf-8")
    blocked = {l.strip() for l in block_file.read_text(encoding="utf-8").splitlines() if l.strip() and not l.startswith("#")}
    glyphs = {e["name"]: chr(FIRST_CP + i) for i, (e, png) in enumerate(zip(registry, pngs)) if png and e["name"] not in blocked}
    # The mod tells the model about the head of this. Registry order is core first, then by popularity, and
    # can't change (it is the codepoint), so what the user added is moved to the front here, latest first
    added = {e["name"]: e.get("added", 0) for e in registry}
    glyphs = dict(sorted(glyphs.items(), key=lambda kv: -added[kv[0]]))
    (data / "emotes.json").write_text(json.dumps({"cells": cells, "glyphs": glyphs}, ensure_ascii=False), encoding="utf-8")
    (data / "registry.json").write_text(json.dumps(registry, indent=0), encoding="utf-8")
    print(f"{len(glyphs)} emotes in the font ({out.stat().st_size / 1048576:.1f} MiB)")
    import zedfont  # sibling file; Zed can't draw this font, so it gets its own rebuilt copy
    zedfont.rebuild_if_configured()


def upsert(registry, name, src, frame, override):
    for entry in registry:
        if entry["name"] == name:
            if override and (entry["src"], entry.get("frame")) != (src, frame):
                entry["src"], entry["frame"] = src, frame
            return False
    registry.append({"name": name, "src": src, "frame": frame})
    return True


def mark_added(registry, names):
    """Puts these at the front of what the model hears about."""
    stamp = 1 + max((e.get("added", 0) for e in registry), default=0)
    for e in registry:
        if e["name"] in names:
            e["added"] = stamp


def main():
    ap = argparse.ArgumentParser(description="Build the Twitch emote font")
    ap.add_argument("--dir", type=Path, default=Path(os.environ.get("TWITCH_EMOTES_DIR") or Path.home() / ".twitch-emotes"),
                    help="data directory (default ~/.twitch-emotes)")
    sub = ap.add_subparsers(dest="cmd", required=True)
    b = sub.add_parser("build", help="fetch the emote lists and build the font")
    b.add_argument("--top", type=int, default=1000, help="how many of 7TV's most used emotes (default 1000)")
    b.add_argument("--ffz", type=int, default=200, help="how many of FFZ's most used emotes (default 200)")
    b.add_argument("--cell-aspect", type=float, help="your terminal cell's width / height (default 0.46; only moves the emote a pixel or two)")
    b.add_argument("--offline", action="store_true", help="rebuild from the registry, fetch nothing new")
    a = sub.add_parser("add", help="add one emote")
    a.add_argument("name", help="its exact 7TV name, or its 7tv.app link")
    a.add_argument("rest", nargs="*", metavar="URL|@FRAME")
    c = sub.add_parser("channel", help="add the 7TV, BTTV and FFZ emotes of a Twitch channel")
    c.add_argument("login")
    sub.add_parser("list", help="print the emote names")
    sub.add_parser("anim", help="pack the animations that are missing")
    args = ap.parse_args()

    data = args.dir
    data.mkdir(parents=True, exist_ok=True)
    reg_file, cfg_file = data / "registry.json", data / "config.json"
    registry = json.loads(reg_file.read_text(encoding="utf-8")) if reg_file.exists() else []
    cfg = {"cell_aspect": 0.46, **(json.loads(cfg_file.read_text()) if cfg_file.exists() else {})}

    if args.cmd == "list":
        print(" ".join(e["name"] for e in registry))
        return

    if args.cmd == "anim":
        write_anims(data, missing_anims(data, registry))
        return

    if args.cmd == "add":
        src = next((r for r in args.rest if not r.startswith("@")), None)
        frame = next((int(r[1:]) for r in args.rest if r.startswith("@")), None)
        by_link = emote_7tv(args.name) if not src else None
        if by_link:
            args.name, src = by_link
        src = src or find_7tv(args.name)
        if not src:
            sys.exit(f"no emote called exactly {args.name!r} on 7TV (names are case sensitive); pass a URL")
        if not upsert(registry, args.name, src, frame, override=True):
            print(f"{args.name} was already in, source updated")
        else:
            print(f"added {args.name}")
        mark_added(registry, {args.name})
        write_outputs(data, registry, cfg)
        # The new one, plus all others if this pack has no animations yet: a half-filled index would
        # keep the mod from downloading the rest
        todo = missing_anims(data, registry)
        write_anims(data, todo + [e for e in registry if e["name"] == args.name and e not in todo])
        return

    if args.cmd == "channel":
        m = re.fullmatch(r"(?:(?:https?://)?(?:www\.|m\.)?twitch\.tv/|@)?(\w{1,25})/?", args.login, re.ASCII)
        if not m:
            sys.exit(f"{args.login!r} is not a Twitch channel name")
        title, found, flagged, down = channel_emotes(m[1].lower())
        words = Words(data)
        blocked = {l.strip() for l in (data / "block.txt").read_text(encoding="utf-8").splitlines()} if (data / "block.txt").exists() else set()
        picked = {name: src for name, src in found if words.looks_like_emote(name) and name not in blocked}
        also = f"; {' and '.join(down)} did not answer, run it again later for those" if down else ""
        if not picked:
            sys.exit(f"no emotes to add from {title}{also}")
        have = {e["name"]: e for e in registry}
        changed = set()
        for name, src in picked.items():
            old = have.get(name)
            # Same 7TV or BTTV emote in another size: keep ours, core.txt picked its frame by hand
            if old and old["src"].rsplit("/", 1)[0] == src.rsplit("/", 1)[0]:
                continue
            upsert(registry, name, src, None, override=True)
            changed.add(name)
        mark_added(registry, set(picked))
        write_outputs(data, registry, cfg)
        todo = missing_anims(data, registry)
        write_anims(data, todo + [e for e in registry if e["name"] in changed and e not in todo])
        print(f"{len(picked)} emotes from {title}, {len(changed)} of them new here. "
              f"Left out {len(found) - len(picked)} that read as ordinary words or are blocked, and {flagged} that are flagged{also}")
        return

    if args.cell_aspect:
        cfg["cell_aspect"] = args.cell_aspect
    cfg_file.write_text(json.dumps(cfg))
    core = read_list(HERE / "core.txt")
    for name, src, frame in core:
        upsert(registry, name, src, frame, override=True)
    if not args.offline:
        words = Words(data)
        fetched = []
        for label, fn, n in (("7TV", top_7tv, args.top), ("FFZ", top_ffz, args.ffz)):
            try:
                got = fn(n) if n > 0 else []
            except Exception as e:
                print(f"warning: {label} top list failed: {type(e).__name__}: {e}", file=sys.stderr)
                got = []
            fetched += got
        added = sum(upsert(registry, name, src, None, override=False) for name, src in fetched if words.looks_like_emote(name))
        print(f"{len(core)} core + {added} new from the top lists")
    write_outputs(data, registry, cfg)
    write_anims(data, missing_anims(data, registry))


if __name__ == "__main__":
    try:
        from PIL import Image
        from fontTools.fontBuilder import FontBuilder
        from fontTools.ttLib import newTable
        from fontTools.ttLib.tables.BitmapGlyphMetrics import SmallGlyphMetrics
        from fontTools.ttLib.tables.C_B_D_T_ import cbdt_bitmap_format_17
        from fontTools.ttLib.tables.E_B_L_C_ import BitmapSizeTable, SbitLineMetrics, Strike, eblc_index_sub_table_1
    except ImportError as e:
        sys.exit(f"emotefont needs fonttools and pillow ({e}).\n  pip install fonttools pillow\nor run it with: uv run {Path(__file__).name}")
    main()
