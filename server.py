"""Ratsnest server: Python standard library only.

  GET  /api/sites               the list of sites
  POST /api/sites               make a site               {data}            -> {id, rev}
  GET  /api/sites/<id>          one site                                    -> {rev, data}
  PUT  /api/sites/<id>          save it                   {rev, data}       -> {rev}   (409 if someone saved in between)
  DELETE /api/sites/<id>        moves it to data/trash/
  POST /api/files?name=         a picture or PDF for a page (raw body)      -> {id, url}
  GET  /files/<id>
  POST /api/read                have pictures or a document read (reader.py) -> {job};  GET or DELETE /api/read/<job> to follow or stop it
  PUT  /api/me/key              your own Anthropic API key  {key}  -> what /api/me says about it;  DELETE takes it out
  GET  /api/question/space      what to ask in your own Claude app instead; or /paper for documents
  /api/me, /api/auth/…, /api/people, /api/invites    who's signed in, and the accounts (accounts.py)

On your own computer it listens on 127.0.0.1 and there's no signing in. With RATSNEST_HOST set to anything else (the Docker image does)
everyone has to sign in; there's no way to switch that off. Writes always need the X-Ratsnest header, which other web pages open in the
same browser can't send.

Settings (environment variables, all optional):
  RATSNEST_HOST, RATSNEST_PORT, RATSNEST_DATA
  RATSNEST_AUTH=1                              ask for a sign-in on 127.0.0.1 too
  RATSNEST_ADMIN_USER, RATSNEST_ADMIN_PASSWORD make the first account from these instead of the setup code
  RATSNEST_AI_DAILY, RATSNEST_AI_MODEL         most readings a day for each person (40), and the Claude model that does them
"""
import base64
import datetime
import glob
import hashlib
import http.cookies
import ipaddress
import json
import os
import re
import secrets
import shutil
import signal
import sys
import threading
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import accounts
import libs
import reader

ROOT = os.path.dirname(os.path.abspath(__file__))
APP = os.path.join(ROOT, "app")
DATA = os.path.abspath(os.environ.get("RATSNEST_DATA") or os.path.join(ROOT, "data"))
HOST = os.environ.get("RATSNEST_HOST") or "127.0.0.1"
PORT = int(os.environ.get("RATSNEST_PORT") or 8770)
AUTH = HOST not in ("127.0.0.1", "localhost") or os.environ.get("RATSNEST_AUTH") == "1"
libs.folder = os.path.join(DATA, "libs")
reader.folder = DATA

ID_RE = re.compile(r"[a-z0-9][a-z0-9-]{0,63}")
FILE_RE = re.compile(r"[a-f0-9]{24}\.(png|jpg|gif|webp|pdf)")
MAX_SITE, MAX_FILE = 32 << 20, 25 << 20
KEEP_BACKUPS = 14
TYPES = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
         ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp",
         ".pdf": "application/pdf", ".json": "application/json"}
COOKIE = "ratsnest_session"
# what somebody who isn't signed in may load: the sign-in page and what it's made of
PUBLIC = ("/login.html", "/icon.svg", "/css/", "/js/", "/lib/")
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
    return ("default-src 'self'; script-src 'self' " + hashes + "; img-src 'self' data: blob: https:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; "
            "font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'")


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "Ratsnest"
    sys_version = ""

    timeout = 120      # seconds a connection may sit there saying nothing

    def log_message(self, fmt, *args):
        if len(args) > 1 and str(args[1])[:1] in "45":
            # a request Python itself refuses has no path yet
            print(f"{getattr(self, 'command', None) or '?'} {getattr(self, 'path', '?')!a} {args[1]}", flush=True)

    def parse_request(self):
        if self.raw_requestline[:2] == b"\x16\x03":      # the first bytes of an https connection
            self.close_connection = True
            print(f"{self.client_address[0]} tried https on this port, which speaks plain HTTP. In the Cloudflare Tunnel, set the service "
                  "type to HTTP; at home, open http://, not https://", flush=True)
            return False
        return super().parse_request()

    def https(self):
        return (self.headers.get("X-Forwarded-Proto") or "").lower() == "https"

    def visitor(self):
        """The visitor's address, for slowing down guesses. Cloudflare sets this header itself, so nobody outside can choose it."""
        try:
            return str(ipaddress.ip_address((self.headers.get("CF-Connecting-IP") or "").strip()))
        except ValueError:
            return self.client_address[0]

    def token(self):
        try:
            c = http.cookies.SimpleCookie(self.headers.get("Cookie") or "")
        except http.cookies.CookieError:
            return None
        return c[COOKIE].value if COOKIE in c else None

    def cookie(self, token):
        age = accounts.SESSION_DAYS * 86400 if token else 0
        return {"Set_Cookie": f"{COOKIE}={token}; Path=/; HttpOnly; SameSite=Lax; Max-Age={age}" + ("; Secure" if self.https() else "")}

    def send(self, code, body, ctype="application/json", **headers):
        if not isinstance(body, bytes):
            body = json.dumps(body, ensure_ascii=False).encode()
            headers.setdefault("Cache_Control", "no-store")
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        if self.https():
            self.send_header("Strict-Transport-Security", "max-age=31536000")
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

    def json_body(self, limit=MAX_SITE):
        try:
            v = json.loads(self.body(limit))
        except (ValueError, RecursionError):
            raise Problem(400, "That isn't JSON")
        if not isinstance(v, dict):
            raise Problem(400, "Expected an object")
        return v

    def handle_any(self):
        try:
            path = urllib.parse.unquote(urllib.parse.urlsplit(self.path).path)
            if path == "/api/health" and self.command in ("GET", "HEAD"):
                return self.send(200, {"ok": True})
            self.known_host()
            if AUTH and (self.headers.get("X-Forwarded-Proto") or "").lower() == "http":
                return self.to_https()
            if self.command not in ("GET", "HEAD") and self.headers.get("X-Ratsnest") != "1":
                self.close_connection = True
                raise Problem(403, "Missing the X-Ratsnest header")
            if path == "/api/auth/status" and self.command == "GET":
                return self.send(200, {"auth": AUTH, "setup": AUTH and not accounts.has_users()})
            if path.startswith("/api/auth/") and self.command == "POST":
                return self.auth(path[len("/api/auth/"):])
            self.user = accounts.session_user(self.token()) if AUTH else None
            if AUTH and not self.user and not path.startswith(PUBLIC):
                if self.command in ("GET", "HEAD") and not path.startswith(("/api/", "/files/")):
                    return self.send(302, b"", "text/plain", Location="/login.html", Cache_Control="no-store")
                raise Problem(401, "Sign in first")
            self.route(self.command, path)
        except Problem as e:
            if self.command not in ("GET", "HEAD"):
                self.close_connection = True      # its body may still be unread, and would be taken for the next request
            self.send(e.code, e.body)
        except (accounts.Refused, reader.Refused) as e:
            self.close_connection = True
            self.send(400, {"error": str(e)})
        except (BrokenPipeError, ConnectionResetError):
            pass
        except TimeoutError:
            self.close_connection = True
        except Exception as e:
            print(f"{self.command} {self.path}: {type(e).__name__}: {e}", flush=True)
            self.close_connection = True
            self.send(500, {"error": "The server hit a problem; its window says what"})

    do_GET = do_HEAD = do_POST = do_PUT = do_DELETE = handle_any

    def known_host(self):
        """On this computer only its own names are answered, so another site can't point its name here and read along."""
        host = (self.headers.get("Host") or "").rsplit(":", 1)[0].lower()
        if not AUTH and host not in ("localhost", "127.0.0.1"):
            self.close_connection = True
            raise Problem(403, "Open Ratsnest at http://localhost")

    def to_https(self):
        """behind the tunnel, passwords and sign-ins never travel over plain http"""
        host = self.headers.get("Host") or ""
        self.close_connection = True
        if self.command in ("GET", "HEAD") and re.fullmatch(r"[A-Za-z0-9.-]+", host) and re.fullmatch(r"/[!-~]*", self.path):
            return self.send(301, b"", "text/plain", Location=f"https://{host}{self.path}")
        raise Problem(403, "Use https")

    # ---- signing in
    def auth(self, what):
        if not AUTH:
            raise Problem(404, "There's no signing in on this one")
        b = self.json_body(8192)
        if what == "logout":
            accounts.end_session(self.token())
            return self.send(200, {"ok": True}, **self.cookie(""))
        name, ip = accounts.clean_name(b.get("user")), "ip:" + self.visitor()
        shown = name if accounts.NAME_RE.fullmatch(name) else "?"
        keys = [ip, "name:" + shown] if what == "login" else [ip]
        wait = accounts.wait_for(*keys)
        if wait:
            raise Problem(429, f"Too many tries. Wait {wait} seconds")
        if what == "login":
            if not accounts.verify(name, b.get("password")):
                accounts.failed(*keys)
                print(f"[sign-in] wrong name or password for '{shown}' from {ip[3:]}", flush=True)
                raise Problem(403, "That user name and password don't go together")
        elif what == "setup":
            if accounts.has_users():
                raise Problem(403, "This Ratsnest is already set up. Sign in instead")
            if not accounts.right_setup_code(b.get("code")):
                accounts.failed(ip)
                raise Problem(403, "That isn't the setup code. It's in the server's log")
            name = accounts.first_admin(name, b.get("password"), b.get("display"))
            print(f"[sign-in] admin account '{name}' made", flush=True)
        elif what in ("invite", "join"):
            try:
                inv = accounts.open_invite(b.get("token"))
            except accounts.Refused:
                accounts.failed(ip)
                raise
            if what == "invite":      # is this link still good?
                return self.send(200, {"by": accounts.me(inv["by"])["display"] if accounts.role(inv["by"]) else "", "role": accounts.ROLES[inv["role"]]})
            name = accounts.accept(b.get("token"), name, b.get("password"), b.get("display"))
            print(f"[sign-in] '{name}' joined from an invite link", flush=True)
        else:
            raise Problem(404, "Not found")
        accounts.succeeded(*keys)
        self.send(200, accounts.me(name), **self.cookie(accounts.start_session(name)))

    def allow(self, *roles):
        if AUTH and accounts.role(self.user) not in roles:
            raise Problem(403, "You can look at this Ratsnest but not change it" if "editor" in roles else "Only an admin can do that")

    def people(self, method, path):
        """accounts: your own password, and for admins everyone else's"""
        if path == "/api/me/password" and method == "POST":
            b, key = self.json_body(8192), "name:" + self.user
            if accounts.wait_for(key):
                raise Problem(429, f"Too many tries. Wait {accounts.wait_for(key)} seconds")
            if not accounts.verify(self.user, b.get("old")):
                accounts.failed(key)
                raise Problem(400, "Your current password isn't right")
            accounts.set_password(self.user, b.get("password"))
            return self.send(200, {"ok": True}, **self.cookie(accounts.start_session(self.user)))
        self.allow("admin")
        name = path[len("/api/people/"):]
        if path == "/api/people" and method == "GET":
            return self.send(200, {"people": accounts.people(), "invites": accounts.invites()})
        if path == "/api/invites" and method == "POST":
            b = self.json_body(8192)
            return self.send(201, {"token": accounts.invite(self.user, b.get("role"), b.get("note"))})
        if path.startswith("/api/invites/") and method == "DELETE":
            accounts.withdraw(path[len("/api/invites/"):])
            return self.send(200, {"ok": True})
        if path.startswith("/api/people/") and method == "PUT":
            b = self.json_body(8192)
            if "role" in b:
                accounts.set_role(name, b["role"])
            if "password" in b:
                accounts.set_password(name, b["password"])
                if name != self.user:      # whoever set it could sign in as them, and would be reading at their expense
                    accounts.set_ai_key(name, None)
            return self.send(200, {"ok": True})
        if path.startswith("/api/people/") and method == "DELETE":
            accounts.remove(name)
            return self.send(200, {"ok": True})
        raise Problem(404, "Not found")

    def ai_key(self):
        return accounts.ai_key(self.user) if AUTH else reader.local_key()

    def own_key(self, method):
        if method == "PUT":
            self.allow("admin", "editor")
            key = reader.check(self.json_body(8192).get("key"))
        elif method == "DELETE":
            key = None
        else:
            raise Problem(404, "Not found")
        accounts.set_ai_key(self.user, key) if AUTH else reader.set_local_key(key)
        self.send(200, reader.status(self.user, key))

    def route(self, method, path):
        get = method in ("GET", "HEAD")
        if path == "/api/me" and get:
            who = {"auth": True, **accounts.me(self.user)} if AUTH else {"auth": False, "role": "admin"}
            return self.send(200, {**who, "ai": reader.status(self.user, self.ai_key())})
        if path == "/api/me/key":
            return self.own_key(method)
        if AUTH and path.startswith(("/api/me/", "/api/people", "/api/invites")):
            return self.people(method, path)
        if path.startswith("/api/question/") and get:
            return self.send(200, {"text": reader.question(path[len("/api/question/"):])})
        if path == "/api/read" or path.startswith("/api/read/"):
            return self.read(method, path[len("/api/read/"):])
        if not get:
            self.allow(*(("admin",) if method == "DELETE" else ("admin", "editor")))
        if path == "/api/sites":
            if get:
                return self.send(200, list_sites())
            if method == "POST":
                return self.send(201, create_site(self.json_body().get("data")))
        elif path.startswith("/api/sites/"):
            sid = path[len("/api/sites/"):]
            if get:
                return self.send(200, read_site(sid))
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

    def read(self, method, job):
        self.allow("admin", "editor")
        if method == "POST" and not job:
            return self.send(202, {"job": reader.start(self.user, self.ai_key(), self.json_body(reader.MAX_BODY))})
        if job and method == "DELETE":
            reader.stop(self.user, job)
            return self.send(200, {"ok": True})
        found = reader.look(self.user, job) if method == "GET" and job else None
        if not found:
            raise Problem(404, "That reading isn't here any more")
        self.send(200, found)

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


def check_folder():
    try:
        os.makedirs(DATA, exist_ok=True)
        probe = os.path.join(DATA, ".write-test")
        with open(probe, "w") as f:
            f.write("ok")
        os.remove(probe)
    except OSError as e:
        uid = os.getuid() if hasattr(os, "getuid") else "?"
        sys.exit(f"The data folder {DATA} isn't writable ({e}).\n"
                 f"Give it to user id {uid}, or set `user:` in docker-compose.yml to the folder owner's uid:gid.")


def first_account():
    if not accounts.setup_code:
        return
    name, password = os.environ.get("RATSNEST_ADMIN_USER"), os.environ.get("RATSNEST_ADMIN_PASSWORD")
    if name and password:
        try:
            print(f"Made the admin account '{accounts.first_admin(name, password)}' from RATSNEST_ADMIN_USER", flush=True)
        except accounts.Refused as e:
            sys.exit(f"RATSNEST_ADMIN_USER / RATSNEST_ADMIN_PASSWORD: {e}")
    else:
        print("=" * 64 + f"\n  First-time setup: open the site and enter this setup code: {accounts.setup_code}\n" + "=" * 64, flush=True)


def main():
    check_folder()
    if AUTH:
        accounts.init(DATA)
        first_account()
    try:
        srv = Server((HOST, PORT), Handler)
    except OSError as e:
        sys.exit(f"Port {PORT} is taken: Ratsnest may already be running at http://localhost:{PORT}  ({e})")
    if os.environ.get("ANTHROPIC_API_KEY"):
        print("ANTHROPIC_API_KEY isn't used: everybody puts in their own key, in Ratsnest. You can take it out of the settings", flush=True)
    libs.warm()
    print(f"Ratsnest is at http://localhost:{PORT}  (data in {DATA}, {'with sign-in' if AUTH else 'this computer only'})", flush=True)
    # Docker stops a container with SIGTERM: stop taking requests, let a save that's being written finish, then go
    signal.signal(signal.SIGTERM, lambda *_: threading.Thread(target=srv.shutdown, daemon=True).start())
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    srv.server_close()
    for lock in (_lock, accounts._lock):
        lock.acquire(timeout=5)
    print("Ratsnest stopped.", flush=True)


if __name__ == "__main__":
    main()
