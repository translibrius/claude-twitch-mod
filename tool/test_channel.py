# /// script
# requires-python = ">=3.9"
# dependencies = ["fonttools>=4.40", "pillow>=10"]
# ///
"""uv run tool/test_channel.py: channel import against recorded API answers, no network, in a temp folder."""
import copy, io, json, os, sys, tempfile, unittest, urllib.error
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).parent))
import emotefont
from fontTools.fontBuilder import FontBuilder
from fontTools.ttLib import newTable
from fontTools.ttLib.tables.BitmapGlyphMetrics import SmallGlyphMetrics
from fontTools.ttLib.tables.C_B_D_T_ import cbdt_bitmap_format_17
from fontTools.ttLib.tables.E_B_L_C_ import BitmapSizeTable, SbitLineMetrics, Strike, eblc_index_sub_table_1
from PIL import Image

# emotefont only imports these when run as a script
for dep in (FontBuilder, newTable, SmallGlyphMetrics, cbdt_bitmap_format_17, BitmapSizeTable, SbitLineMetrics, Strike, eblc_index_sub_table_1):
    setattr(emotefont, dep.__name__, dep)
emotefont.Image = Image

RECORDED = json.loads((Path(__file__).parent.parent / "browser/test/api/recorded.json").read_text("utf-8"))
ID = "01F6NTA4X80007X1R6PNS21T6E"


def picture(frames):
    out = io.BytesIO()
    ims = [Image.new("RGBA", (64, 64), (40 * i, 90, 200, 255)) for i in range(frames)]
    ims[0].save(out, "WEBP", save_all=True, append_images=ims[1:], duration=100)
    return out.getvalue()


class Channel(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.data = Path(self.tmp.name)
        self.addCleanup(self.tmp.cleanup)
        # Stands in for the downloaded pack and dictionaries
        (self.data / "words-common.txt").write_text("okay\nwhat\nsure\n")
        (self.data / "words-all.txt").write_text("okay\nwhat\nsure\ndance\n")
        self.registry([{"name": "KEKW", "src": "https://cdn.7tv.app/emote/01F61B1440000991F7SWQNMVX7/4x.png", "frame": None},
                       {"name": "peepoClap", "src": "https://cdn.7tv.app/emote/01ARZ3NDEKTSV4RRFFQ69G5FAV/2x.webp", "frame": None}])
        self.api, self.down, self.fetched = copy.deepcopy(RECORDED), set(), []

    def registry(self, entries=None):
        path = self.data / "registry.json"
        if entries is not None:
            path.write_text(json.dumps(entries))
        return json.loads(path.read_text("utf-8"))

    def http(self, url, data=None):
        self.fetched.append(url)
        if any(d in url for d in self.down):
            raise urllib.error.URLError("down")
        if url.startswith("https://cdn."):
            return picture(3 if "7tv" in url else 1)
        path = url.split("/", 3)[3]
        if "/" + path not in self.api:
            raise urllib.error.HTTPError(url, 404, "Not Found", {}, None)
        return json.dumps(self.api["/" + path]).encode()

    def run_tool(self, *args):
        out = io.StringIO()
        with mock.patch.object(emotefont, "http", self.http), mock.patch.object(sys, "argv", ["emotefont", "--dir", str(self.data), *args]), \
                redirect_stdout(out), redirect_stderr(io.StringIO()):
            emotefont.main()
        return out.getvalue()

    def names(self):
        return list(json.loads((self.data / "emotes.json").read_text("utf-8"))["glyphs"])

    def test_import(self):
        said = self.run_tool("channel", "https://www.twitch.tv/xQc")
        # Okay, WHAT?, danse and !roulette read as words or are no plain name; AlienRave is unlisted
        self.assertIn("2 emotes from xQc, 2 of them new here", said)
        self.assertIn("1 that are flagged", said)
        self.assertEqual(self.names(), ["peepoClap", "WideHard", "KEKW"], "the channel's come first")
        self.assertEqual([e["name"] for e in self.registry()], ["KEKW", "peepoClap", "WideHard"], "codepoints must not move")
        self.assertIn("01FNEXWQJG000FZADBM40VPG4E", self.registry()[1]["src"], "the channel's own version wins")
        self.assertEqual((self.data / "generation").read_text(), "1", "one font build for the whole set")
        anims = json.loads((self.data / "anim.json").read_text())
        self.assertTrue(anims["peepoClap"] and anims["WideHard"] == [])
        self.assertFalse(any("ivr.fi" in u for u in self.fetched))
        self.run_tool("channel", "forsen")
        self.assertEqual(self.names()[-3:], ["peepoClap", "WideHard", "KEKW"], "latest import first")

    def test_partial_and_unknown_to_ffz(self):
        del self.api["/v1/room/xqc"]
        self.api["/v2/twitch/user?login=xqc"] = [{"id": "71092938", "displayName": "xQc"}]
        self.down = {"betterttv.net"}
        self.assertIn("BTTV did not answer", self.run_tool("channel", "xqc"))
        self.assertIn("peepoClap", self.names())

    def test_errors_leave_the_pack_alone(self):
        self.api["/v2/twitch/user?login=nobody"] = []
        self.api["/v2/twitch/user?login=empty"] = [{"id": "5"}]
        before = self.registry()
        for login, why in (("nobody", "no Twitch channel"), ("empty", "no emotes"), ("a b", "not a Twitch"), ("../x", "not a Twitch"), ("x?y", "not a Twitch")):
            with self.assertRaises(SystemExit) as e:
                self.run_tool("channel", login)
            self.assertIn(why, str(e.exception))
        self.down = {"://"}
        with self.assertRaises(SystemExit) as e:
            self.run_tool("channel", "xqc")
        self.assertIn("Offline?", str(e.exception))
        self.assertEqual(self.registry(), before)
        self.assertFalse((self.data / "generation").exists())

    def test_hostile_answers(self):
        self.api = {"/v1/room/x": {"room": {"twitch_id": 7}, "sets": {"1": {"emoticons": [{"id": "1/../x", "name": "ffzBad"}, {"id": 4, "name": "ffzOk"}]}}},
                    "/v3/users/twitch/7": {"emote_set": {"emotes": [{"id": "../../evil", "name": "badId"}, {"id": ID, "name": "--dir"}, {"id": ID, "name": "lewdOne", "data": {"flags": 1 << 16}}]}}}
        self.run_tool("channel", "x")
        self.assertEqual(self.names(), ["ffzOk", "KEKW", "peepoClap"])
        self.assertTrue(all(u.startswith("https://") and "evil" not in u for u in self.fetched))

    def test_add_by_link(self):
        self.api[f"/v3/emotes/{ID}"] = {"id": ID, "name": "peepoGiggles"}
        self.assertIn("added peepoGiggles", self.run_tool("add", f"https://7tv.app/emotes/{ID}"))
        self.assertEqual(self.names()[0], "peepoGiggles")


if __name__ == "__main__":
    unittest.main()
