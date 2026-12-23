"""Browser libraries and fonts, served by Ratsnest itself (same idea as Peeg's libs.py).

The first time a file is asked for, the server fetches it from jsDelivr / Google Fonts and keeps it in data/libs/. After that it
works with no internet, which matters for an app you open when the internet is down. Versions are pinned, so a kept file never
changes. Only the packages in LIBS and the one stylesheet in FONTS can be fetched.
"""
import hashlib
import os
import re
import threading
import urllib.parse
import urllib.request

LIBS = {"three@0.160.0", "marked@12.0.2", "dompurify@3.1.6"}
FONTS = ("family=Atkinson+Hyperlegible+Mono:wght@400;500;600&family=Atkinson+Hyperlegible+Next:wght@400;500;600;700"
         "&display=swap")
NPM = "https://cdn.jsdelivr.net/npm/"
FONTS_CSS = "https://fonts.googleapis.com/css2?"
GSTATIC = "https://fonts.gstatic.com/"
HOSTS = {"cdn.jsdelivr.net", "fonts.googleapis.com", "fonts.gstatic.com"}
# Google picks the font format by browser: ask as a current Chrome so it answers with woff2
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"
MAX = 20 << 20
PATH_RE = re.compile(r"[A-Za-z0-9._@+/-]{1,300}")
TYPES = {".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".woff2": "font/woff2"}
WARM = ["/lib/npm/three@0.160.0/build/three.module.js",
        "/lib/npm/three@0.160.0/examples/jsm/controls/OrbitControls.js",
        "/lib/npm/marked@12.0.2/marked.min.js", "/lib/npm/dompurify@3.1.6/dist/purify.min.js", "/lib/fonts.css"]

folder = "data/libs"      # server.py points this at the data folder
_lock = threading.Lock()


class NotFound(Exception):
    pass


class _SameHosts(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if urllib.parse.urlsplit(newurl).hostname not in HOSTS:
            raise NotFound("that library moved off its site")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


_opener = urllib.request.build_opener(_SameHosts)


def _fetch(url):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "*/*"})
    with _opener.open(req, timeout=60) as r:
        data = r.read(MAX + 1)
    if len(data) > MAX:
        raise NotFound("that file is too big")
    return data


def _resolve(path):
    if path == "/lib/fonts.css":
        return os.path.join(folder, "fonts-" + hashlib.sha256(FONTS.encode()).hexdigest()[:12] + ".css"), FONTS_CSS + FONTS
    for prefix, base, sub in (("/lib/npm/", NPM, "npm"), ("/lib/gstatic/", GSTATIC, "gstatic")):
        if path.startswith(prefix):
            rest = path[len(prefix):]
            if not PATH_RE.fullmatch(rest) or ".." in rest or "//" in rest or rest.endswith("/"):
                raise NotFound("bad library path")
            if sub == "npm" and not any(rest.startswith(lib + "/") for lib in LIBS):
                raise NotFound("not one of the app's libraries")
            if sub == "gstatic" and path.encode() not in _our_fonts():
                raise NotFound("not one of the app's fonts")
            return os.path.join(folder, sub, *rest.split("/")), base + rest
    raise NotFound("unknown library")


def _our_fonts():
    try:
        with open(_resolve("/lib/fonts.css")[0], "rb") as f:
            return re.findall(rb"/lib/gstatic/[A-Za-z0-9._/-]+", f.read())
    except OSError:
        return []


def get(path):
    """/lib/… → (bytes, content type); raises NotFound"""
    local, url = _resolve(path)
    ctype = TYPES.get(os.path.splitext(local)[1].lower(), "application/octet-stream")
    if not os.path.isfile(local):
        with _lock:
            if not os.path.isfile(local):
                data = _fetch(url)
                if path == "/lib/fonts.css":
                    data = data.replace(GSTATIC.encode(), b"/lib/gstatic/")
                os.makedirs(os.path.dirname(local), exist_ok=True)
                with open(local + ".part", "wb") as f:
                    f.write(data)
                os.replace(local + ".part", local)
    with open(local, "rb") as f:
        return f.read(), ctype


def warm():
    """fetch what the page needs at start, in the background, so the next start works offline"""
    def run():
        for path in WARM:
            try:
                get(path)
            except Exception as e:
                print(f"[libs] couldn't fetch {path}: {e}", flush=True)
        for font in set(_our_fonts()):
            try:
                get(font.decode())
            except Exception as e:
                print(f"[libs] couldn't fetch a font: {e}", flush=True)
    threading.Thread(target=run, daemon=True, name="libs-warm").start()
