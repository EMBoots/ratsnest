"""Ratsnest server: Python standard library only.

  GET  /api/sites               the list of sites
  POST /api/sites               make a site               {data}            -> {id, rev}
  GET  /api/sites/<id>          one site                                    -> {rev, data}
  PUT  /api/sites/<id>          save it                   {rev, data}       -> {rev}   (409 if someone saved in between)
  DELETE /api/sites/<id>        moves it to data/trash/
  POST /api/files?name=         a picture or PDF for a page (raw body)      -> {id, url}
  GET  /files/<id>

There are no accounts yet, so it only listens on this computer. Writes need the X-Ratsnest header and a Host we know, which keeps
other web pages open in the same browser from talking to it.
"""
import base64
import datetime
import glob
import hashlib
import json
import os
import re
import secrets
import shutil
import sys
import threading
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import libs

ROOT = os.path.dirname(os.path.abspath(__file__))
APP = os.path.join(ROOT, "app")
DATA = os.path.abspath(os.environ.get("RATSNEST_DATA") or os.path.join(ROOT, "data"))
PORT = int(os.environ.get("RATSNEST_PORT") or 8770)
libs.folder = os.path.join(DATA, "libs")

ID_RE = re.compile(r"[a-z0-9][a-z0-9-]{0,63}")
FILE_RE = re.compile(r"[a-f0-9]{24}\.(png|jpg|gif|webp|pdf)")
MAX_SITE, MAX_FILE = 32 << 20, 25 << 20
KEEP_BACKUPS = 14
TYPES = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
         ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp",
         ".pdf": "application/pdf", ".json": "application/json"}
_lock = threading.RLock()


class Problem(Exception):
    def __init__(self, code, text, **more):
        super().__init__(text)
        self.code, self.body = code, {"error": text, **more}


# ------------------------------------------------------------------ sites on disk
def site_path(sid):
    if not ID_RE.fullmatch(sid):
        raise Problem(404, "No site with that name")
    return os.path.join(DATA, "sites", sid + ".json")


def read_site(sid):
    try:
        with open(site_path(sid), encoding="utf-8") as f:
            return json.load(f)
    except FileNotFoundError:
        raise Problem(404, "That site isn't here (any more)")


def write_json(path, value):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path + ".part", "w", encoding="utf-8") as f:
        json.dump(value, f, ensure_ascii=False, indent=1)
        f.flush()
        os.fsync(f.fileno())
    os.replace(path + ".part", path)


def backup(sid):
    """the first save of a day keeps a copy of how the site was before it"""
    src = site_path(sid)
    if not os.path.isfile(src):
        return
    folder = os.path.join(DATA, "backups", sid)
    dst = os.path.join(folder, datetime.date.today().isoformat() + ".json")
    if os.path.exists(dst):
        return
    os.makedirs(folder, exist_ok=True)
    shutil.copy2(src, dst)
    for old in sorted(glob.glob(os.path.join(glob.escape(folder), "*.json")))[:-KEEP_BACKUPS]:
        os.remove(old)


def check_data(data):
    if not isinstance(data, dict) or not isinstance(data.get("name"), str) or not data["name"].strip():
        raise Problem(400, "A site needs a name")
    for key in ("rooms", "racks", "devices", "cables", "pages", "models", "vlans"):
        rows = data.setdefault(key, [])
        if not isinstance(rows, list) or not all(isinstance(x, dict) for x in rows):
            raise Problem(400, f"'{key}' should be a list")
    return data


def list_sites():
    out = []
    for path in glob.glob(os.path.join(glob.escape(DATA), "sites", "*.json")):
        sid = os.path.basename(path)[:-5]
        if not ID_RE.fullmatch(sid):
            continue
        try:
            with open(path, encoding="utf-8") as f:
                d = json.load(f)["data"]
            out.append({"id": sid, "name": d["name"], "racks": len(d["racks"]), "devices": len(d["devices"]), "pages": len(d["pages"])})
        except (ValueError, KeyError, TypeError, OSError) as e:
            print(f"[sites] {path} can't be read: {e}", flush=True)
    return sorted(out, key=lambda s: s["name"].lower())


def create_site(data):
    data = check_data(data)
    base = re.sub(r"[^a-z0-9]+", "-", data["name"].lower()).strip("-")[:40] or "site"
    with _lock:
        sid, n = base, 2
        while os.path.exists(site_path(sid)):
            sid, n = f"{base}-{n}", n + 1
        write_json(site_path(sid), {"rev": 1, "data": data})
    return {"id": sid, "rev": 1}


def save_site(sid, rev, data):
    data = check_data(data)
    with _lock:
        now = read_site(sid)
        if rev != now["rev"]:
            raise Problem(409, "This site was changed in another window", rev=now["rev"])
        backup(sid)
        write_json(site_path(sid), {"rev": now["rev"] + 1, "data": data})
        return {"rev": now["rev"] + 1}


def delete_site(sid):
    with _lock:
        read_site(sid)
        trash = os.path.join(DATA, "trash")
        os.makedirs(trash, exist_ok=True)
        stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M%S")
        os.replace(site_path(sid), os.path.join(trash, f"{sid}-{stamp}.json"))
    return {"ok": True}


def sniff(b):
    if b.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if b.startswith(b"\xff\xd8\xff"):
        return "jpg"
    if b[:6] in (b"GIF87a", b"GIF89a"):
        return "gif"
    if b[:4] == b"RIFF" and b[8:12] == b"WEBP":
        return "webp"
    if b.startswith(b"%PDF-"):
        return "pdf"
    raise Problem(415, "Only pictures (PNG, JPEG, GIF, WebP) and PDFs can go in a page")


def save_file(body):
    name = secrets.token_hex(12) + "." + sniff(body)
    folder = os.path.join(DATA, "files")
    os.makedirs(folder, exist_ok=True)
    with open(os.path.join(folder, name), "wb") as f:
        f.write(body)
    return {"id": name, "url": "/files/" + name}


# ------------------------------------------------------------------ http
def csp():
    with open(os.path.join(APP, "index.html"), encoding="utf-8", newline="") as f:
        html = f.read()
    inline = re.findall(r"<script\b(?![^>]*\bsrc=)[^>]*>(.*?)</script>", html, re.S)
    hashes = " ".join("'sha256-" + base64.b64encode(hashlib.sha256(s.replace("\r\n", "\n").encode()).digest()).decode() + "'" for s in inline)
    return ("default-src 'self'; script-src 'self' " + hashes + "; img-src 'self' data: blob: https:; style-src 'self' 'unsafe-inline'; "
            "font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'")


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "Ratsnest"
    sys_version = ""

    def log_message(self, fmt, *args):
        if len(args) > 1 and str(args[1])[:1] in "45":
            print(f"{self.command} {self.path} {args[1]}", flush=True)

    def send(self, code, body, ctype="application/json", **headers):
        if not isinstance(body, bytes):
            body = json.dumps(body, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        for k, v in headers.items():
            self.send_header(k.replace("_", "-"), v)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def body(self, limit):
        try:
            n = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            n = -1
        if n < 0 or n > limit:
            self.close_connection = True
            raise Problem(413, "That's too big")
        return self.rfile.read(n)

    def json_body(self):
        try:
            v = json.loads(self.body(MAX_SITE))
        except ValueError:
            raise Problem(400, "That isn't JSON")
        if not isinstance(v, dict):
            raise Problem(400, "Expected an object")
        return v

    def handle_any(self):
        try:
            host = (self.headers.get("Host") or "").rsplit(":", 1)[0].lower()
            if host not in ("localhost", "127.0.0.1"):
                self.close_connection = True
                raise Problem(403, "Open Ratsnest at http://localhost")
            if self.command not in ("GET", "HEAD") and self.headers.get("X-Ratsnest") != "1":
                self.close_connection = True
                raise Problem(403, "Missing the X-Ratsnest header")
            path = urllib.parse.unquote(urllib.parse.urlsplit(self.path).path)
            self.route(self.command, path)
        except Problem as e:
            if self.command not in ("GET", "HEAD"):
                self.close_connection = True      # its body may still be unread, and would be taken for the next request
            self.send(e.code, e.body)
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as e:
            print(f"{self.command} {self.path}: {type(e).__name__}: {e}", flush=True)
            self.close_connection = True
            self.send(500, {"error": "The server hit a problem; its window says what"})

    do_GET = do_HEAD = do_POST = do_PUT = do_DELETE = handle_any

    def route(self, method, path):
        get = method in ("GET", "HEAD")
        if path == "/api/sites":
            if get:
                return self.send(200, list_sites(), Cache_Control="no-store")
            if method == "POST":
                return self.send(201, create_site(self.json_body().get("data")))
        elif path.startswith("/api/sites/"):
            sid = path[len("/api/sites/"):]
            if get:
                return self.send(200, read_site(sid), Cache_Control="no-store")
            if method == "PUT":
                b = self.json_body()
                return self.send(200, save_site(sid, b.get("rev"), b.get("data")))
            if method == "DELETE":
                return self.send(200, delete_site(sid))
        elif path == "/api/files" and method == "POST":
            return self.send(201, save_file(self.body(MAX_FILE)))
        elif path.startswith("/files/") and get:
            name = path[len("/files/"):]
            full = os.path.join(DATA, "files", name)
            if FILE_RE.fullmatch(name) and os.path.isfile(full):
                with open(full, "rb") as f:
                    return self.send(200, f.read(), TYPES[os.path.splitext(name)[1]], Cache_Control="private, max-age=31536000, immutable")
        elif path.startswith("/lib/") and get:
            try:
                data, ctype = libs.get(path)
            except libs.NotFound as e:
                raise Problem(404, str(e))
            except OSError as e:
                raise Problem(502, f"Couldn't fetch a library the page needs: {e}")
            return self.send(200, data, ctype, Cache_Control="public, max-age=31536000, immutable")
        elif get and not path.startswith("/api/"):
            return self.static(path)
        raise Problem(404, "Not found")

    def static(self, path):
        full = os.path.normpath(os.path.join(APP, path.lstrip("/") or "index.html"))
        ctype = TYPES.get(os.path.splitext(full)[1].lower())
        if not full.startswith(APP + os.sep) or not ctype or not os.path.isfile(full):
            raise Problem(404, "Not found")
        with open(full, "rb") as f:
            data = f.read()
        more = {"Content_Security_Policy": csp()} if full.endswith(".html") else {}
        self.send(200, data, ctype, Cache_Control="no-cache", **more)


class Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = os.name != "nt"     # on Windows this would let a second copy share the port


def main():
    try:
        srv = Server(("127.0.0.1", PORT), Handler)
    except OSError:
        sys.exit(f"Port {PORT} is taken: Ratsnest may already be running at http://localhost:{PORT}")
    libs.warm()
    print(f"Ratsnest is at http://localhost:{PORT}  (data in {DATA})", flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
