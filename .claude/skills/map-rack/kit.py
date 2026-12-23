"""The /map-rack command's helper. Python standard library only; nothing here goes online.

  look FOLDER                          what's in it; makes upright, numbered copies of the pictures in FOLDER/map-rack/
  stills VIDEO                         the sharpest stills of a video, as pictures next to it (needs ffmpeg)
  zoom FOLDER NUMBER L T R B           part of a picture, enlarged; fractions of it from 0 to 1
  names SITE.json                      the device names in a Ratsnest site, nothing else
  pack FOLDER                          checks FOLDER/map-rack/answer.json and writes FOLDER/ratsnest-import.json

Pictures are turned, cut and shrunk by whichever is there: Pillow, Windows' own System.Drawing, or ffmpeg.
"""
import base64
import collections
import json
import math
import os
import re
import shutil
import struct
import subprocess
import sys

PICTURES, VIDEOS = (".jpg", ".jpeg", ".png", ".webp", ".gif"), (".mp4", ".mov", ".m4v", ".webm", ".mkv", ".avi")
EDGE, MOST_STILLS, OUT, WORK = 2576, 12, "ratsnest-import.json", "map-rack"
HERE = os.path.dirname(os.path.abspath(__file__))


class Stop(Exception):
    """the text is for whoever runs it"""


# ------------------------------------------------------------------ pictures
def size(path):
    """(width, height, how it's turned) from a picture's header; the size is as it's stored, before turning"""
    with open(path, "rb") as f:
        b = f.read(1 << 20)
    if b[:8] == b"\x89PNG\r\n\x1a\n":
        return (*struct.unpack(">II", b[16:24]), 1)
    if b[:4] == b"GIF8":
        return (*struct.unpack("<HH", b[6:10]), 1)
    if b[:4] == b"RIFF" and b[8:12] == b"WEBP":
        if b[12:16] == b"VP8X":
            return 1 + int.from_bytes(b[24:27], "little"), 1 + int.from_bytes(b[27:30], "little"), 1
        if b[12:16] == b"VP8L":
            n = int.from_bytes(b[21:25], "little")
            return 1 + (n & 0x3FFF), 1 + (n >> 14 & 0x3FFF), 1
        w, h = struct.unpack("<HH", b[26:30])
        return w & 0x3FFF, h & 0x3FFF, 1
    turn, i = 1, 2
    while b[:2] == b"\xff\xd8" and i + 9 < len(b) and b[i] == 0xFF:
        kind, n = b[i + 1], int.from_bytes(b[i + 2:i + 4], "big")
        if kind in (0xC0, 0xC1, 0xC2):
            h, w = struct.unpack(">HH", b[i + 5:i + 9])
            return w, h, turn
        if kind == 0xE1 and b[i + 4:i + 10] == b"Exif\0\0":
            turn = exif_turn(b[i + 10:i + 2 + n])
        i += 2 + n
    raise Stop(f"{os.path.basename(path)} isn't a picture I can open. Save it as JPEG or PNG")


def exif_turn(t):
    try:
        e = "<" if t[:2] == b"II" else ">"
        at = struct.unpack(e + "I", t[4:8])[0]
        for k in range(struct.unpack(e + "H", t[at:at + 2])[0]):
            tag, _, _, value = struct.unpack(e + "HHIH", t[at + 2 + k * 12:at + 12 + k * 12])
            if tag == 0x112:
                return value if 1 <= value <= 8 else 1
    except struct.error:
        pass
    return 1


# the names come in as variables, never as part of the script
WINDOWS = r"""
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$b = $env:KIT_BOX.Split(',') | ForEach-Object { [int]$_ }
$i = [System.Drawing.Image]::FromFile($env:KIT_FROM)
if ($env:KIT_TURN -ne '1') { $i.RotateFlip([System.Drawing.RotateFlipType][int]@(0, 0, 4, 2, 6, 5, 1, 7, 3)[[int]$env:KIT_TURN]) }
$o = New-Object System.Drawing.Bitmap $b[4], $b[5]
$g = [System.Drawing.Graphics]::FromImage($o)
$g.InterpolationMode = 'HighQualityBicubic'
$g.PixelOffsetMode = 'HighQuality'
$g.Clear([System.Drawing.Color]::White)
$to = New-Object System.Drawing.Rectangle 0, 0, $b[4], $b[5]
$g.DrawImage($i, $to, $b[0], $b[1], $b[2], $b[3], [System.Drawing.GraphicsUnit]::Pixel)
$jpeg = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }
$p = New-Object System.Drawing.Imaging.EncoderParameters 1
$p.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter ([System.Drawing.Imaging.Encoder]::Quality), ([long]88)
$o.Save($env:KIT_TO, $jpeg, $p)
$g.Dispose(); $o.Dispose(); $i.Dispose()
"""


def with_pillow(src, dst, turn, box, out):
    from PIL import Image, ImageOps
    with Image.open(src) as im:
        im = ImageOps.exif_transpose(im).convert("RGB")
        im.crop((box[0], box[1], box[0] + box[2], box[1] + box[3])).resize(out, Image.LANCZOS).save(dst, "JPEG", quality=88)


def with_windows(src, dst, turn, box, out):
    if src.lower().endswith(".webp"):
        raise OSError("System.Drawing doesn't open WebP")
    env = {**os.environ, "KIT_FROM": os.path.abspath(src), "KIT_TO": os.path.abspath(dst), "KIT_TURN": str(turn), "KIT_BOX": ",".join(map(str, (*box, *out)))}
    run(["powershell", "-NoProfile", "-NonInteractive", "-Command", WINDOWS], env=env)


FLIPS = {2: "hflip,", 3: "hflip,vflip,", 4: "vflip,", 5: "transpose=0,", 6: "transpose=1,", 7: "transpose=3,", 8: "transpose=2,"}


def with_ffmpeg(src, dst, turn, box, out):
    run(["ffmpeg", "-v", "error", "-y", "-noautorotate", "-i", os.path.abspath(src), "-vf",
         f"{FLIPS.get(turn, '')}crop={box[2]}:{box[3]}:{box[0]}:{box[1]}:exact=1,scale={out[0]}:{out[1]}:flags=lanczos", "-frames:v", "1", "-q:v", "3", os.path.abspath(dst)])


def run(cmd, **more):
    p = subprocess.run(cmd, stdin=subprocess.DEVNULL, capture_output=True, **more)
    if p.returncode:
        raise OSError(p.stderr.decode("utf-8", "replace").strip()[-400:] or f"{cmd[0]} failed")
    return p


def tools():
    out = []
    try:
        import PIL.ImageOps  # noqa: F401
        out.append(with_pillow)
    except ImportError:
        pass
    if os.name == "nt":
        out.append(with_windows)
    if shutil.which("ffmpeg"):
        out.append(with_ffmpeg)
    return out


def draw(src, dst, part=(0, 0, 1, 1), edge=EDGE, most=1):
    """part of a picture, the right way up, as a JPEG no longer than edge; made up to `most` times bigger. -> False if nothing here can do it"""
    w, h, turn = size(src)
    if turn > 4:
        w, h = h, w
    x, y = min(w - 1, int(part[0] * w)), min(h - 1, int(part[1] * h))
    box = x, y, max(1, min(w - x, round((part[2] - part[0]) * w))), max(1, min(h - y, round((part[3] - part[1]) * h)))
    k = min(most, edge / max(box[2:]))
    out = max(1, round(box[2] * k)), max(1, round(box[3] * k))
    for tool in tools():
        try:
            tool(src, dst, turn, box, out)
            return True
        except (OSError, ValueError) as e:
            print(f"({tool.__name__[5:]} couldn't: {e})", file=sys.stderr)
    return False


# ------------------------------------------------------------------ what's in the folder
def listing(folder):
    try:
        with open(os.path.join(folder, WORK, "pictures.json"), encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        raise Stop(f"Run look on {folder} first")


def look(folder):
    if not os.path.isdir(folder):
        raise Stop(f"There's no folder {folder}")
    work, pics, other = os.path.join(folder, WORK), [], collections.defaultdict(list)
    for name in sorted(os.listdir(folder), key=lambda n: [int(x) if x.isdigit() else x for x in re.split(r"(\d+)", n.lower())]):
        path, ext = os.path.join(folder, name), os.path.splitext(name)[1].lower()
        if not os.path.isfile(path) or name == OUT:
            continue
        kind = "picture" if ext in PICTURES else "Videos (stills makes pictures of them)" if ext in VIDEOS else "PDFs, to read as they are" if ext == ".pdf" else \
            "Can't be opened: save as JPEG first" if ext in (".heic", ".heif") else "Not opened: for Ratsnest's Import, if they're configs or tables"
        (pics if kind == "picture" else other[kind]).append(name)
    os.makedirs(work, exist_ok=True)
    done, bad = [], []
    for name in pics:
        src, copy = os.path.join(folder, name), f"{len(done) + 1:02}.jpg"
        try:
            if not draw(src, os.path.join(work, copy)):
                copy = f"{len(done) + 1:02}{os.path.splitext(name)[1].lower()}"
                shutil.copyfile(src, os.path.join(work, copy))
            done.append({"name": name, "file": copy})
        except Stop as e:
            bad.append(str(e))
    with open(os.path.join(work, "pictures.json"), "w", encoding="utf-8") as f:
        json.dump(done, f, ensure_ascii=False, indent=1)
    print(f"{len(done)} pictures. Open the copies:" if done else "No pictures.")
    for i, p in enumerate(done, 1):
        print(f"  {i}  {os.path.join(work, p['file'])}   ({p['name']})")
    for b in bad:
        print(f"  {b}")
    for kind, names in other.items():
        print(f"{kind}:\n  " + "\n  ".join(names))
    if not tools():
        print("Nothing here can zoom in: pip install pillow, or ffmpeg, would add that.")


def zoom(folder, number, *part):
    pics = listing(folder)
    try:
        n, part = int(number), [min(1.0, max(0.0, float(p))) for p in part]
        src = os.path.join(folder, pics[n - 1]["name"]) if n > 0 else None
        if not src or len(part) != 4 or part[0] >= part[2] or part[1] >= part[3]:
            raise ValueError
    except (ValueError, IndexError):
        raise Stop(f"zoom takes a picture's number (1 to {len(pics)}) and left, top, right, bottom as fractions from 0 to 1")
    dst = os.path.join(folder, WORK, "zoom-{:02}-{}.jpg".format(n, "-".join(f"{round(p * 1000):04}" for p in part)))
    if not draw(src, dst, part, 2000, 3):      # out of the picture itself, not the smaller copy
        raise Stop("Nothing here can zoom in: pip install pillow, or ffmpeg, would add that")
    print(dst)


# ------------------------------------------------------------------ video, the same way app/js/import/media.js does it
def stills(video):
    if not shutil.which("ffmpeg"):
        raise Stop("This needs ffmpeg, which isn't here")
    if not os.path.isfile(video):
        raise Stop(f"There's no {video}")
    video, W, H = os.path.abspath(video), 192, 108
    about = subprocess.run(["ffmpeg", "-hide_banner", "-i", video], stdin=subprocess.DEVNULL, capture_output=True).stderr.decode("utf-8", "replace")
    m = re.search(r"Duration: (\d+):(\d+):([\d.]+)", about)
    if not m or "Video:" not in about:
        raise Stop("ffmpeg can't read that as a video")
    long = max(0.1, int(m[1]) * 3600 + int(m[2]) * 60 + float(m[3]))
    n = max(1, min(72, math.ceil(long * 2.5)))
    raw = run(["ffmpeg", "-v", "error", "-i", video, "-vf", f"fps={n / long:.6f},scale={W}:{H}", "-f", "rawvideo", "-pix_fmt", "gray", "-"]).stdout
    seen = [((i + 0.5) * long / n, *judge(raw[i * W * H:(i + 1) * W * H], W, H)) for i in range(len(raw) // (W * H))]
    if not seen:
        raise Stop("There's no picture in that video")
    parts, pick = min(MOST_STILLS, len(seen)), []
    for k in range(parts):
        best = max(seen[k * len(seen) // parts:(k + 1) * len(seen) // parts], key=lambda s: s[1])
        if pick and sum(abs(a - b) for a, b in zip(pick[-1][2], best[2])) / len(best[2]) < 5:
            pick[-1] = max(pick[-1], best, key=lambda s: s[1])
        else:
            pick.append(best)
    base = os.path.splitext(video)[0]
    for t, *_ in pick:
        out = f"{base} at {t:06.1f}s.jpg"
        run(["ffmpeg", "-v", "error", "-y", "-ss", f"{min(t, max(0, long - 0.1)):.3f}", "-i", video, "-frames:v", "1", "-q:v", "2", out])
        print(out)


def judge(px, w, h):
    """how sharp it is, and a tiny copy to compare it by"""
    total = square = n = 0
    for y in range(1, h - 1):
        row = y * w
        for x in range(row + 1, row + w - 1):
            v = 4 * px[x] - px[x - 1] - px[x + 1] - px[x - w] - px[x + w]
            total += v
            square += v * v
            n += 1
    tiny = [sum(sum(px[y * w + c * 12:y * w + c * 12 + 12]) for y in range(r * 12, r * 12 + 12)) / 144 for r in range(9) for c in range(16)]
    return square / n - (total / n) ** 2, tiny


# ------------------------------------------------------------------ the answer
def schema():
    with open(os.path.join(HERE, "rules.md"), encoding="utf-8") as f:
        return json.loads(re.search(r"```json\n(.*?)\n```", f.read(), re.S).group(1))


def fits(v, s, at="answer"):
    """-> what's wrong with it, by the parts of JSON Schema that rules.md uses"""
    if "anyOf" in s:
        tries = [fits(v, x, at) for x in s["anyOf"]]
        return [] if [] in tries else tries[0]
    kinds = s["type"] if isinstance(s["type"], list) else [s["type"]]
    is_a = {"null": v is None, "string": isinstance(v, str), "integer": type(v) is int, "number": type(v) in (int, float), "array": isinstance(v, list), "object": isinstance(v, dict)}
    if not any(is_a[k] for k in kinds):
        return [f"{at} should be {' or '.join(kinds)}"]
    if "enum" in s and v not in s["enum"]:
        return [f"{at} is '{v}', which isn't one of: {', '.join(s['enum'])}"]
    if isinstance(v, dict):
        out = [f"{at} has no {k}" for k in s["required"] if k not in v] + [f"{at} has a {k}, which doesn't belong there" for k in v if k not in s["properties"]]
        return out + [p for k in v if k in s["properties"] for p in fits(v[k], s["properties"][k], f"{at}.{k}")]
    if isinstance(v, list):
        return [p for i, x in enumerate(v) for p in fits(x, s["items"], f"{at}[{i}]")]
    return []


def check(a, pictures):
    """-> (what has to be put right, what deserves another look)"""
    wrong, odd = fits(a, schema()), []
    if wrong:
        return wrong, odd
    devices, ends = {d["id"]: d for d in a["devices"]}, collections.defaultdict(list)
    if len(devices) < len(a["devices"]):
        wrong.append("two devices have the same id")
    names = collections.Counter(d["name"].strip().lower() for d in a["devices"] if d["name"])
    odd += [f"{c} devices are called '{n}'. Is it the same one twice?" for n, c in names.items() if c > 1]
    for i, x in [*enumerate(a["devices"]), *enumerate(a["cables"])]:
        if x["picture"] is not None and not 1 <= x["picture"] <= pictures:
            wrong.append(f"picture {x['picture']} doesn't exist; there are {pictures}")
        if not 0 <= x["confidence"] <= 1:
            wrong.append(f"a confidence is {x['confidence']}; it runs from 0 to 1")
    for i, c in enumerate(a["cables"]):
        for end in ("from", "to"):
            d, port = c[end + "_device"], (c[end + "_port"] or "").strip().lower()
            if d is None:
                continue
            if d not in devices:
                wrong.append(f"cables[{i}] goes {end} '{d}', which isn't a device")
                continue
            most, name = devices[d]["rj45_ports"], devices[d]["name"] or d
            if port:
                ends[name, port].append(i)
            if port.isdigit() and most and int(port) > most + (devices[d]["sfp_ports"] or 0):
                odd.append(f"cables[{i}] is in port {port} of {name}, which has {most} ports")
        if c["from_device"] == c["to_device"]:
            odd.append(f"cables[{i}] goes from {c['from_device']} to itself")
    used = {c[e] for c in a["cables"] for e in ("from_device", "to_device")}
    odd += [f"{d['name'] or d['id']}, a {d['kind']}, has no cables in the list. If the pictures show leads in it, list them, counted if they can't be read"
            for d in a["devices"] if d["kind"] in ("panel", "switch") and d["id"] not in used]
    odd += [f"{' and '.join(f'cables[{i}]' for i in who)} are in the same port, {port} of {name}" for (name, port), who in ends.items() if len(who) > 1]
    return wrong, odd


def pack(folder):
    pics, work = listing(folder), os.path.join(folder, WORK)
    try:
        with open(os.path.join(work, "answer.json"), encoding="utf-8-sig") as f:
            a = json.load(f)
    except OSError:
        raise Stop(f"There's no {os.path.join(work, 'answer.json')} yet")
    except ValueError as e:
        raise Stop(f"answer.json isn't JSON: {e}")
    wrong, odd = check(a, len(pics))
    if wrong:
        raise Stop("Put right first:\n  " + "\n  ".join(dict.fromkeys(wrong)))
    out = os.path.join(folder, OUT)
    pictures = []
    for p in pics:
        with open(os.path.join(work, p["file"]), "rb") as f:
            pictures.append({"name": p["name"], "data": base64.b64encode(f.read()).decode()})
    with open(out, "w", encoding="utf-8") as f:
        json.dump({"ratsnest_import": 1, "answer": a, "pictures": pictures}, f, ensure_ascii=False)
    loose = sum(c["to_device"] is None for c in a["cables"])
    if odd:
        print("Look at these again:\n  " + "\n  ".join(odd))
    print(f"{len(a['devices'])} devices, {len(a['cables'])} cables ({loose} with an open end), {len(pics)} pictures: {out}")


def names(path):
    try:
        with open(path, encoding="utf-8") as f:
            d = json.load(f)
        print("\n".join(str(x["name"]) for x in d.get("data", d)["devices"]))
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        raise Stop("That isn't a Ratsnest site file")


def main(args):
    for s in (sys.stdout, sys.stderr):
        s.reconfigure(encoding="utf-8")
    jobs = {"look": (look, 1), "stills": (stills, 1), "zoom": (zoom, 6), "names": (names, 1), "pack": (pack, 1)}
    if not args or args[0] not in jobs or len(args) - 1 != jobs[args[0]][1]:
        sys.exit(__doc__)
    try:
        jobs[args[0]][0](*args[1:])
    except (Stop, OSError) as e:
        sys.exit(str(e))


if __name__ == "__main__":
    main(sys.argv[1:])
