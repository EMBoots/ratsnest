"""Claude Code's /map-rack: its helper and its rules. Tests every picture tool that's here (CI has Pillow and ffmpeg). Run: python tests/test_map_rack.py"""
import contextlib
import io
import json
import os
import shutil
import struct
import subprocess
import sys
import tempfile
import unittest
import zlib
from concurrent.futures import ThreadPoolExecutor

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SKILL = os.path.join(ROOT, ".claude", "skills", "map-rack")
sys.path[:0] = [ROOT, SKILL]
import kit  # noqa: E402
import reader  # noqa: E402

W, H = 96, 64
COLORS = {"red": (220, 30, 30), "green": (30, 200, 30), "blue": (30, 30, 220), "white": (240, 240, 240)}
WHERE = {(0, 0): "red", (1, 0): "green", (0, 1): "blue", (1, 1): "white"}      # corners: right?, bottom?


def upright(x, y):
    return COLORS[WHERE[x >= W // 2, y >= H // 2]]


def png(path, turn=1):
    """the four-colour picture, stored the way a camera held like that stores it"""
    at = {1: lambda r, c: (c, r), 2: lambda r, c: (W - 1 - c, r), 3: lambda r, c: (W - 1 - c, H - 1 - r), 4: lambda r, c: (c, H - 1 - r), 5: lambda r, c: (r, c),
          6: lambda r, c: (W - 1 - r, c), 7: lambda r, c: (W - 1 - r, H - 1 - c), 8: lambda r, c: (r, H - 1 - c)}[turn]
    w, h = (H, W) if turn > 4 else (W, H)
    raw = b"".join(b"\0" + b"".join(bytes(upright(*at(r, c))) for c in range(w)) for r in range(h))
    chunk = lambda k, d: struct.pack(">I", len(d)) + k + d + struct.pack(">I", zlib.crc32(k + d))      # noqa: E731
    with open(path, "wb") as f:
        f.write(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b""))


def turned(path, turn):
    """marks a JPEG as taken with the camera turned"""
    with open(path, "rb") as f:
        b = f.read()
    exif = b"Exif\0\0MM\0*\0\0\0\x08\0\x01" + struct.pack(">HHIHH", 0x112, 3, 1, turn, 0) + b"\0\0\0\0"
    with open(path, "wb") as f:
        f.write(b[:2] + b"\xff\xe1" + struct.pack(">H", len(exif) + 2) + exif + b[2:])


def pixels(path, spots):
    """the colours at some spots (fractions), read with whatever is here"""
    w, h, _ = kit.size(path)
    spots = [(min(w - 1, int(x * w)), min(h - 1, int(y * h))) for x, y in spots]
    if kit.with_pillow in kit.tools():
        from PIL import Image
        with Image.open(path) as im:
            return [im.convert("RGB").getpixel(s) for s in spots]
    if os.name == "nt":
        script = "Add-Type -AssemblyName System.Drawing; $i=New-Object System.Drawing.Bitmap $env:P; foreach($s in $env:S.Split(' ')){$x,$y=$s.Split(',');$c=$i.GetPixel([int]$x,[int]$y);\"$($c.R) $($c.G) $($c.B)\"}; $i.Dispose()"
        out = subprocess.run(["powershell", "-NoProfile", "-Command", script], env={**os.environ, "P": path, "S": " ".join(f"{x},{y}" for x, y in spots)}, capture_output=True, text=True, check=True).stdout
        return [tuple(map(int, line.split())) for line in out.splitlines() if line.strip()]
    raw = subprocess.run(["ffmpeg", "-v", "error", "-noautorotate", "-i", path, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], capture_output=True, check=True).stdout
    return [tuple(raw[(y * w + x) * 3:(y * w + x) * 3 + 3]) for x, y in spots]


def nearest(c):
    return min(COLORS, key=lambda k: sum((a - b) ** 2 for a, b in zip(COLORS[k], c)))


def said(fn, *args):
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        fn(*args)
    return out.getvalue()


def device(i, **more):
    return {"id": i, "name": None, "kind": "switch", "maker_and_model": None, "rj45_ports": 24, "sfp_ports": 4, "height_u": 1, "rack": None, "u": None, "order_from_top": None, "room": None,
            "ip": None, "mac": None, "serial": None, "picture": 1, "evidence": "seen", "confidence": 0.9, **more}


def cable(a, ap, b, bp, **more):
    return {"from_device": a, "from_port": ap, "to_device": b, "to_port": bp, "color": "blue", "type": None, "label": None, "vlan": None, "picture": None, "evidence": "followed it", "confidence": 0.9, **more}


def answer(devices, cables):
    return {"summary": "", "devices": devices, "cables": cables, "vlans": [], "not_readable": []}


class Folder(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = os.path.join(tmp.name, "Größe & co 'x' $(1)")      # a folder name that would trip a careless script
        os.mkdir(self.dir)

    def path(self, *names):
        return os.path.join(self.dir, *names)

    @unittest.skipUnless(kit.tools(), "nothing here can cut a picture")
    def test_pictures_come_out_the_right_way_up(self):
        def one(job):
            tool, turn = job
            src, dst = self.path(f"{tool.__name__}{turn}.jpg"), self.path(f"{tool.__name__}{turn}-out.jpg")
            png(src + ".png", turn)
            w, h, _ = kit.size(src + ".png")
            tool(src + ".png", src, 1, (0, 0, w, h), (w, h))
            turned(src, turn)
            self.assertEqual(kit.size(src), (w, h, turn))
            tool(src, dst, turn, (0, 0, W, H), (W * 2, H * 2))
            self.assertEqual(kit.size(dst), (W * 2, H * 2, 1), job)
            self.assertEqual([nearest(c) for c in pixels(dst, [(0.2, 0.2), (0.8, 0.2), (0.2, 0.8), (0.8, 0.8)])], ["red", "green", "blue", "white"], job)
            # the top right corner only
            tool(src, dst, turn, (W // 2 + 4, 4, 40, 20), (120, 60))
            self.assertEqual({nearest(c) for c in pixels(dst, [(0.1, 0.1), (0.9, 0.9)])}, {"green"}, job)
        with ThreadPoolExecutor(4) as pool:
            list(pool.map(one, [(tool, turn) for tool in kit.tools() for turn in range(1, 9)]))

    def test_from_a_folder_to_a_file(self):
        for n in ("rack 10.png", "rack 2.png"):
            png(self.path(n))
        for n, text in (("core.cfg", "enable secret hunter2"), ("map.pdf", "%PDF-"), ("walk.mp4", ""), ("IMG_1.HEIC", ""), ("broken.jpg", "nope")):
            with open(self.path(n), "w") as f:
                f.write(text)
        out = said(kit.look, self.dir)
        self.assertLess(out.index("rack 2.png"), out.index("rack 10.png"))
        for words in ("2 pictures", "broken.jpg isn't a picture", "Not opened", "core.cfg", "walk.mp4", "map.pdf", "HEIC"):
            self.assertIn(words, out)
        self.assertNotIn("hunter2", out)
        if kit.tools():
            cut = said(kit.zoom, self.dir, "2", "0.5", "0", "1", "0.5").strip()
            self.assertEqual(nearest(pixels(cut, [(0.5, 0.5)])[0]), "green")
        for bad in (("3", "0", "0", "1", "1"), ("0", "0", "0", "1", "1"), ("1", "0.5", "0", "0.5", "1"), ("1", "a", "0", "1", "1")):
            with self.assertRaises(kit.Stop):
                kit.zoom(self.dir, *bad)
        with self.assertRaisesRegex(kit.Stop, "no .*answer.json"):
            kit.pack(self.dir)
        with open(self.path("map-rack", "answer.json"), "w", encoding="utf-8") as f:
            json.dump(answer([device("d1", name="SW-Größe")], [cable("d1", "3", None, None)]), f, ensure_ascii=False)
        self.assertIn("1 devices, 1 cables (1 with an open end), 2 pictures", said(kit.pack, self.dir))
        with open(self.path("ratsnest-import.json"), encoding="utf-8") as f:
            got = json.load(f)
        self.assertEqual((got["ratsnest_import"], got["answer"]["devices"][0]["name"], [p["name"] for p in got["pictures"]]), (1, "SW-Größe", ["rack 2.png", "rack 10.png"]))
        self.assertIn("2 pictures", said(kit.look, self.dir))      # its own file isn't taken for one of theirs

    def test_what_the_check_finds(self):
        def about(devices, cables, pictures=1):
            return "\n".join(sum(kit.check(answer(devices, cables), pictures), []))
        two = [device("d1", name="SW1"), device("d2", name="PP", kind="panel")]
        self.assertEqual(about(two, [cable("d1", "1", "d2", "1"), cable("d2", "1 rear", None, None)]), "")
        for words, devices, cables in (
                ("isn't one of", [device("d1", kind="toaster")], []), ("has no evidence", [{k: v for k, v in device("d1").items() if k != "evidence"}], []), ("doesn't belong", [device("d1", box=1)], []),
                ("should be integer or null", [device("d1", rj45_ports="24")], []), ("same id", [device("d1"), device("d1")], []), ("isn't a device", two, [cable("d1", "1", "d7", "1")]),
                ("picture 4 doesn't exist", [device("d1", picture=4)], []), ("same port, 5 of SW1", two, [cable("d1", "5", "d2", "1"), cable("d2", "2", "d1", "5")]),
                ("which has 24 ports", two, [cable("d1", "40", "d2", "1")]), ("same one twice", [device("d1", name="A"), device("d2", name="a ")], []), ("from 0 to 1", [device("d1", confidence=95)], []),
                ("PP, a panel, has no cables", two, [cable("d1", "1", None, None)])):
            self.assertIn(words, about(devices, cables))

    def test_names_only(self):
        with open(self.path("s.json"), "w") as f:
            json.dump({"rev": 1, "data": {"devices": [{"name": "SW1", "ip": "10.0.0.1"}]}}, f)
        self.assertEqual(said(kit.names, self.path("s.json")), "SW1\n")

    @unittest.skipUnless(shutil.which("ffmpeg"), "no ffmpeg here")
    def test_stills_of_a_video(self):
        film = self.path("walk.mp4")
        subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=red:s=640x360:d=2:r=20", "-f", "lavfi", "-i", "testsrc=s=640x360:d=2:r=20", "-filter_complex", "[0][1]concat=n=2:v=1", film], check=True)
        made = said(kit.stills, film).split("\n")[:-1]
        self.assertTrue(2 <= len(made) <= 12, made)
        self.assertTrue(all(kit.size(p) == (640, 360, 1) for p in made))
        self.assertIn(f"{len(made)} pictures", said(kit.look, self.dir))


class Rules(unittest.TestCase):
    def test_they_are_what_the_server_asks(self):
        with open(os.path.join(SKILL, "rules.md"), encoding="utf-8") as f:
            self.assertEqual(f.read(), reader.rules(), "run: python reader.py")
        self.assertEqual(json.dumps(kit.schema(), separators=(",", ":")), reader.by_hand())


if __name__ == "__main__":
    unittest.main(verbosity=1)
