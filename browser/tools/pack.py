#!/usr/bin/env python3
# /// script
# requires-python = ">=3.9"
# dependencies = ["pillow>=10"]
# ///
"""pack: turns an emote registry into what the extension ships.

  uv run tools/pack.py [registry.json]     default ~/.twitch-emotes/registry.json (claude-twitch-mod builds it)

Writes ext/emotes/<index>.webp and ext/emotes.js. Files are numbered because names clash on
case-insensitive disks (catJam / catJAM) and `D:` is not a file name at all.
"""
import hashlib, io, json, sys, urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
OUT, CACHE = ROOT / "ext" / "emotes", ROOT / ".cache"
PX = 56  # drawn about 26 px tall, so this covers 2x displays
MAX_FRAMES = 60

# Real words, so only drawn where they can't be one: see `plain` in match.js
PLAIN = {"Clap", "Clueless", "Aware", "EZ", "BASED", "Stare", "D:", "Classic", "Kappa", "NOTED", "Chatting", "Nessie"}
BLOCK = {"AAAA", "NOP", "EDM"}  # the DNS record, the opcode, the music
# Not something your boss should see a chatbot say
HORNY = set("""YuuBooty TooLewd BootyTime PantsGrab PawgChamp COCKA lickL lickR LICKA LickYou LIZUN peepoSex Wankge GroupWankge
forsenCoomer AREYOUAGIRL gachiHYPER gachiW gachiRoll gachiGASM gachiBASS""".split())


def fetch(src):
    path = CACHE / hashlib.sha1(src.encode()).hexdigest()
    if not path.exists():
        req = urllib.request.Request(src, headers={"User-Agent": "Mozilla/5.0 emote-pack"})
        path.write_bytes(urllib.request.urlopen(req, timeout=30).read())
    return path.read_bytes()


def convert(src):
    """Every frame cropped to one shared box (or it would jitter), PX tall, animated WebP."""
    # 7TV's png is one frame; the webp beside it moves
    raw = fetch(src.replace("_static.png", ".webp").replace(".png", ".webp") if "cdn.7tv.app" in src else src)
    img = Image.open(io.BytesIO(raw))
    frames, times, box = [], [], None
    for k in range(getattr(img, "n_frames", 1)):
        img.seek(k)
        f = img.convert("RGBA")
        frames.append(f)
        times.append(img.info.get("duration") or 100)
        b = f.getchannel("A").getbbox()
        if b:
            box = b if box is None else (min(box[0], b[0]), min(box[1], b[1]), max(box[2], b[2]), max(box[3], b[3]))
    step = -(-len(frames) // MAX_FRAMES)
    times = [sum(times[i:i + step]) for i in range(0, len(times), step)]
    box = box or (0, 0, *img.size)
    w = max(1, round((box[2] - box[0]) * PX / (box[3] - box[1])))
    small = [f.crop(box).resize((w, PX), Image.LANCZOS) for f in frames[::step]]
    out = io.BytesIO()
    if len(small) > 1:
        small[0].save(out, "WEBP", save_all=True, append_images=small[1:], duration=times, loop=0, quality=70, method=4)
    else:
        small[0].save(out, "WEBP", quality=85, method=6)
    return out.getvalue()


def icon(px):
    k = px * 4 / 128
    im = Image.new("RGBA", (px * 4, px * 4))
    d = ImageDraw.Draw(im)
    s = lambda *v: [x * k for x in v]
    d.rounded_rectangle(s(12, 14, 116, 98), 26 * k, fill="#7c3aed")
    d.polygon(s(34, 90, 34, 118, 66, 90), fill="#7c3aed")
    d.ellipse(s(36, 36, 54, 60), fill="white")
    d.ellipse(s(74, 36, 92, 60), fill="white")
    d.chord(s(38, 46, 90, 88), 0, 180, fill="white")
    im.resize((px, px), Image.LANCZOS).save(ROOT / "ext" / f"icon{px}.png")


def main():
    registry = json.loads(Path(sys.argv[1] if len(sys.argv) > 1 else Path.home() / ".twitch-emotes/registry.json").read_text("utf-8"))
    OUT.mkdir(parents=True, exist_ok=True)
    CACHE.mkdir(exist_ok=True)

    def one(entry):
        try:
            return convert(entry["src"])
        except Exception as e:
            print(f"  skipped {entry['name']}: {type(e).__name__}: {e}", file=sys.stderr)

    registry = [e for e in registry if e["name"] not in BLOCK | HORNY]
    with ThreadPoolExecutor(8) as pool:
        packed = [(e["name"], data) for e, data in zip(registry, pool.map(one, registry)) if data]
    for old in OUT.glob("*.webp"):
        old.unlink()
    for i, (_, data) in enumerate(packed):
        (OUT / f"{i}.webp").write_bytes(data)
    names = [n for n, _ in packed]
    (ROOT / "ext" / "emotes.js").write_text(
        "// Written by tools/pack.py. Position = file name in emotes/, best known first\n"
        f"globalThis.EMOTES = {json.dumps(' '.join(names))}.split(' ')\n"
        f"globalThis.PLAIN_EMOTES = {json.dumps(sorted(PLAIN))}\n", "utf-8", newline="\n")
    for px in (16, 48, 128):
        icon(px)
    print(f"{len(names)} emotes, {sum(len(d) for _, d in packed) / 1048576:.1f} MiB")


if __name__ == "__main__":
    main()
