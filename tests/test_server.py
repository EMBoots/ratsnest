"""The server's own tests, on a spare port with a throwaway data folder. Run: python tests/test_server.py"""
import http.client
import time
import ssl
import io
import contextlib
import json
import os
import re
import socket
import sys
import tempfile
import threading
import unittest

tmp = tempfile.TemporaryDirectory()
os.environ["RATSNEST_DATA"] = tmp.name
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import accounts  # noqa: E402
import server  # noqa: E402

srv = server.Server(("127.0.0.1", 0), server.Handler)
PORT = srv.server_address[1]
threading.Thread(target=srv.serve_forever, daemon=True).start()
PNG = b"\x89PNG\r\n\x1a\n" + b"\0" * 20


def call(method, path, body=None, headers=None, raw=False):
    c = http.client.HTTPConnection("127.0.0.1", PORT, timeout=5)
    h = {"X-Ratsnest": "1", **(headers or {})}
    data = body if raw or body is None else json.dumps(body)
    c.request(method, path, data, {k: v for k, v in h.items() if v is not None})
    r = c.getresponse()
    out = r.read()
    c.close()
    return r.status, (json.loads(out) if r.getheader("Content-Type") == "application/json" else out), r


def make(name="Depot"):
    return call("POST", "/api/sites", {"data": {"name": name}})[1]["id"]


class Sites(unittest.TestCase):
    def test_make_save_and_read_back(self):
        sid = make("Größe 1")
        code, got, _ = call("PUT", f"/api/sites/{sid}", {"rev": 1, "data": {"name": "Größe 1", "pages": [{"id": "p", "title": "Ünï"}]}})
        self.assertEqual((code, got), (200, {"rev": 2}))
        self.assertEqual(call("GET", f"/api/sites/{sid}")[1]["data"]["pages"][0]["title"], "Ünï")

    def test_same_name_gets_its_own_file(self):
        self.assertNotEqual(make("Twin"), make("Twin"))

    def test_an_old_copy_cannot_overwrite_a_newer_one(self):
        sid = make()
        call("PUT", f"/api/sites/{sid}", {"rev": 1, "data": {"name": "New"}})
        code, got, _ = call("PUT", f"/api/sites/{sid}", {"rev": 1, "data": {"name": "Old"}})
        self.assertEqual((code, got["rev"]), (409, 2))
        self.assertEqual(call("GET", f"/api/sites/{sid}")[1]["data"]["name"], "New")

    def test_first_save_of_the_day_keeps_a_backup(self):
        sid = make("Backed up")
        call("PUT", f"/api/sites/{sid}", {"rev": 1, "data": {"name": "Changed"}})
        folder = os.path.join(tmp.name, "backups", sid)
        with open(os.path.join(folder, os.listdir(folder)[0]), encoding="utf-8") as f:
            self.assertEqual(json.load(f)["data"]["name"], "Backed up")

    def test_delete_goes_to_the_trash(self):
        sid = make("Gone")
        self.assertEqual(call("DELETE", f"/api/sites/{sid}")[0], 200)
        self.assertEqual(call("GET", f"/api/sites/{sid}")[0], 404)
        self.assertTrue(any(n.startswith(sid) for n in os.listdir(os.path.join(tmp.name, "trash"))))

    def test_bad_data_is_refused(self):
        for data in (None, [], {}, {"name": " "}, {"name": "x", "racks": "no"}, {"name": "x", "racks": [1]}):
            self.assertEqual(call("POST", "/api/sites", {"data": data})[0], 400, data)
        self.assertEqual(call("POST", "/api/sites", b"{nope", raw=True)[0], 400)


class Guards(unittest.TestCase):
    def test_writes_need_the_header(self):
        self.assertEqual(call("POST", "/api/sites", {"data": {"name": "x"}}, {"X-Ratsnest": None})[0], 403)

    def test_other_host_names_are_refused(self):
        self.assertEqual(call("GET", "/api/sites", headers={"Host": "evil.example"})[0], 403)

    def test_paths_stay_inside_their_folder(self):
        for p in ("/../server.py", "/..%2fserver.py", "/%2e%2e/server.py", "/..%5cserver.py", "/js/../../server.py", "/C:/Windows/win.ini", "/api/sites/..%2f..%2fx", "/files/..%2fsites%2fx.json", "/lib/../server.py"):
            self.assertEqual(call("GET", p)[0], 404, p)

    def test_page_has_a_content_policy(self):
        code, _, r = call("GET", "/")
        self.assertEqual(code, 200)
        self.assertIn("script-src 'self' 'sha256-", r.getheader("Content-Security-Policy"))

    def test_a_refused_write_does_not_garble_the_next_request(self):
        s = socket.create_connection(("127.0.0.1", PORT), timeout=5)
        body = b"GET /api/sites HTTP/1.1\r\nHost: localhost\r\n\r\n"
        s.sendall(b"POST /nowhere HTTP/1.1\r\nHost: localhost\r\nX-Ratsnest: 1\r\nContent-Length: " + str(len(body)).encode() + b"\r\n\r\n" + body)
        got = b""
        try:
            while chunk := s.recv(4096):
                got += chunk
        except ConnectionError:
            pass
        s.close()
        self.assertEqual(got.count(b"HTTP/1.1 "), 1)


class Files(unittest.TestCase):
    def test_picture_round_trip(self):
        code, got, _ = call("POST", "/api/files", PNG, raw=True)
        self.assertEqual(code, 201)
        code, data, r = call("GET", got["url"])
        self.assertEqual((code, data, r.getheader("Content-Type")), (200, PNG, "image/png"))

    def test_html_and_svg_are_refused(self):
        for b in (b"<html><script>1</script>", b"<svg xmlns='http://www.w3.org/2000/svg'/>", b""):
            self.assertEqual(call("POST", "/api/files", b, raw=True)[0], 415)


class NotHttp(unittest.TestCase):
    """requests so broken that Python's server refuses them before it knows the path"""
    def say(self, raw):
        out, errors = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(errors), socket.create_connection(("127.0.0.1", PORT), 5) as c:
            c.sendall(raw)
            c.shutdown(socket.SHUT_WR)
            while c.recv(4096):
                pass
            time.sleep(.1)
        self.assertNotIn("Traceback", errors.getvalue())
        return out.getvalue()

    def test_https_to_the_http_port(self):
        tls, sent = ssl.MemoryBIO(), ssl.MemoryBIO()
        ctx = ssl.create_default_context()
        with self.assertRaises(ssl.SSLWantReadError):
            ctx.wrap_bio(tls, sent, server_hostname="map.example").do_handshake()
        hello = sent.read()
        for raw in (hello, hello[:11] + b"a b c\r\n\r\n"):      # as it comes, and with bytes that look like a request line
            self.assertIn("plain HTTP", self.say(raw + b"\n"))

    def test_nonsense(self):
        self.assertNotIn("\x1b", self.say(b"GET /\x1b[31m HTTP/9.x\r\n\r\n"))


class WithPeople:
    """RATSNEST_HOST=0.0.0.0, as in Docker: everybody signs in"""
    PW = "correct horse 9"

    def setUp(self):
        super().setUp()
        for n in ("accounts.json", "sessions.json"):
            if os.path.exists(os.path.join(tmp.name, n)):
                os.remove(os.path.join(tmp.name, n))
        server.AUTH = True
        accounts.init(tmp.name)
        self.admin = self.sign("setup", {"code": accounts.setup_code, "user": "Boss", "password": self.PW})

    def tearDown(self):
        super().tearDown()
        server.AUTH = False

    def sign(self, what, body, **headers):
        code, got, r = call("POST", "/api/auth/" + what, body, headers)
        self.assertEqual(code, 200, got)
        return {"Cookie": r.getheader("Set-Cookie").split(";")[0]}

    def join(self, role, name):
        token = call("POST", "/api/invites", {"role": role}, self.admin)[1]["token"]
        return token, self.sign("join", {"token": token, "user": name, "password": self.PW})


class Hosted(WithPeople, unittest.TestCase):
    def test_nothing_without_signing_in(self):
        for m, p in (("GET", "/api/sites"), ("GET", "/api/me"), ("GET", "/api/question/space"), ("GET", "/api/people"), ("GET", "/files/" + "a" * 24 + ".png"), ("POST", "/api/sites"), ("POST", "/api/files"),
                     ("PUT", "/api/sites/x"), ("DELETE", "/api/sites/x"), ("GET", "/css/../api/sites"), ("GET", "//api/sites"), ("GET", "/%61pi/sites")):
            code, body, _ = call(m, p, {} if m != "GET" else None)
            self.assertIn(code, (302, 401, 404), (m, p))
            self.assertNotIsInstance(body, list)
        code, _, r = call("GET", "/")
        self.assertEqual((code, r.getheader("Location")), (302, "/login.html"))
        self.assertEqual(call("GET", "/login.html")[0], 200)
        self.assertEqual(call("GET", "/api/health", headers={"Host": "127.0.0.1"})[1], {"ok": True})

    def test_setup_happens_once_and_needs_the_code(self):
        self.assertIsNone(accounts.setup_code)
        self.assertEqual(call("POST", "/api/auth/setup", {"code": "", "user": "evil", "password": self.PW})[0], 403)
        os.remove(os.path.join(tmp.name, "accounts.json"))
        accounts.init(tmp.name)
        self.assertEqual(call("POST", "/api/auth/setup", {"code": "AAAA-AAAA", "user": "evil", "password": self.PW})[0], 403)
        self.assertFalse(accounts.has_users())

    def test_a_damaged_accounts_file_does_not_reopen_setup(self):
        with open(os.path.join(tmp.name, "accounts.json"), "w") as f:
            f.write("{oops")
        with self.assertRaises(ValueError):
            accounts.init(tmp.name)

    def test_only_hashes_are_stored(self):
        token, cookie = self.join("editor", "pat")
        text = ""
        for n in ("accounts.json", "sessions.json"):
            with open(os.path.join(tmp.name, n), encoding="utf-8") as f:
                text += f.read()
        for secret in (self.PW, token, cookie["Cookie"].split("=")[1]):
            self.assertNotIn(secret, text)

    def test_roles(self):
        _, look = self.join("viewer", "vi")
        _, edit = self.join("editor", "ed")
        sid = call("POST", "/api/sites", {"data": {"name": "Shared"}}, edit)[1]["id"]
        self.assertEqual(call("GET", f"/api/sites/{sid}", headers=look)[0], 200)
        for who, m, p, body in ((look, "PUT", f"/api/sites/{sid}", {"rev": 1, "data": {"name": "x"}}), (look, "POST", "/api/sites", {"data": {"name": "x"}}), (look, "POST", "/api/files", {}), (look, "POST", "/api/read", {}), (look, "GET", "/api/read/x", None),
                                (look, "DELETE", f"/api/sites/{sid}", None), (edit, "DELETE", f"/api/sites/{sid}", None), (edit, "GET", "/api/people", None),
                                (edit, "POST", "/api/invites", {"role": "admin"}), (edit, "PUT", "/api/people/ed", {"role": "admin"}), (look, "DELETE", "/api/people/boss", None)):
            self.assertEqual(call(m, p, body, who)[0], 403, (m, p))
        self.assertEqual(call("PUT", f"/api/sites/{sid}", {"rev": 1, "data": {"name": "Shared"}}, edit)[0], 200)
        self.assertEqual(call("DELETE", f"/api/sites/{sid}", headers=self.admin)[0], 200)

    def test_invite_works_once_and_can_be_withdrawn(self):
        token, _ = self.join("viewer", "one")
        self.assertEqual(call("POST", "/api/auth/join", {"token": token, "user": "two", "password": self.PW})[0], 400)
        token = call("POST", "/api/invites", {"role": "viewer"}, self.admin)[1]["token"]
        iid = call("GET", "/api/people", headers=self.admin)[1]["invites"][0]["id"]
        call("DELETE", f"/api/invites/{iid}", headers=self.admin)
        self.assertEqual(call("POST", "/api/auth/join", {"token": token, "user": "two", "password": self.PW})[0], 400)

    def test_removing_or_resetting_somebody_signs_them_out(self):
        for act in (("PUT", {"password": "another one 77"}), ("DELETE", None)):
            _, c = self.join("editor", "tmp")
            self.assertEqual(call("GET", "/api/me", headers=c)[0], 200)
            self.assertEqual(call(act[0], "/api/people/tmp", act[1], self.admin)[0], 200)
            self.assertEqual(call("GET", "/api/me", headers=c)[0], 401)
            if act[0] == "PUT":
                call("DELETE", "/api/people/tmp", headers=self.admin)

    def test_somebody_stays_admin(self):
        self.assertEqual(call("PUT", "/api/people/boss", {"role": "viewer"}, self.admin)[0], 400)
        self.assertEqual(call("DELETE", "/api/people/boss", headers=self.admin)[0], 400)

    def test_password_change_and_sign_out(self):
        self.assertEqual(call("POST", "/api/me/password", {"old": "wrong", "password": "a new one 123"}, self.admin)[0], 400)
        code, _, r = call("POST", "/api/me/password", {"old": self.PW, "password": "a new one 123"}, self.admin)
        now = {"Cookie": r.getheader("Set-Cookie").split(";")[0]}
        self.assertEqual((code, call("GET", "/api/me", headers=self.admin)[0], call("GET", "/api/me", headers=now)[0]), (200, 401, 200))
        call("POST", "/api/auth/logout", {}, now)
        self.assertEqual(call("GET", "/api/me", headers=now)[0], 401)

    def test_guessing_gets_slower(self):
        codes = [call("POST", "/api/auth/login", {"user": "boss", "password": "guess %d" % i})[0] for i in range(6)]
        self.assertEqual(codes, [403] * 5 + [429])
        self.assertEqual(call("POST", "/api/auth/login", {"user": "boss", "password": self.PW}, {"CF-Connecting-IP": "203.0.113.9"})[0], 429)
        accounts._fails.clear()
        self.sign("login", {"user": "BOSS ", "password": self.PW})

    def test_behind_the_tunnel(self):
        code, _, r = call("GET", "/x?y=1", headers={"Host": "map.example", "X-Forwarded-Proto": "http"})
        self.assertEqual((code, r.getheader("Location")), (301, "https://map.example/x?y=1"))
        self.assertEqual(call("POST", "/api/auth/login", {}, {"Host": "map.example", "X-Forwarded-Proto": "http"})[0], 403)
        code, _, r = call("POST", "/api/auth/login", {"user": "boss", "password": self.PW}, {"Host": "map.example", "X-Forwarded-Proto": "https"})
        self.assertEqual(code, 200)
        for part in ("HttpOnly", "Secure", "SameSite=Lax"):
            self.assertIn(part, r.getheader("Set-Cookie"))
        self.assertIn("max-age", r.getheader("Strict-Transport-Security"))

    def test_odd_input(self):
        for b in ({"user": None}, {"user": {"a": 1}, "password": []}, {"user": "boss", "password": "x" * 5000}, {}):
            self.assertIn(call("POST", "/api/auth/login", b)[0], (403, 429))
        self.assertEqual(call("POST", "/api/auth/login", b"[" * 5000, raw=True)[0], 400)
        self.assertEqual(call("POST", "/api/auth/login", b"x" * 9000, raw=True)[0], 413)


class Image(unittest.TestCase):
    def test_dockerfile_copies_every_module(self):
        root = server.ROOT
        with open(os.path.join(root, "Dockerfile"), encoding="utf-8") as f:
            copied = set(re.search(r"^COPY (.*\.py) \./$", f.read(), re.M).group(1).split())
        self.assertEqual(copied, {n for n in os.listdir(root) if n.endswith(".py")})


class FakeClaude(server.BaseHTTPRequestHandler):
    """stands in for the API: answers with the next script in `plays`, keeps what it was sent"""
    plays, seen = [], []

    def do_GET(self):      # the list of models, which is how a key is checked
        code, text = {"Bearer sk-ant-wrong-000000": (401, "invalid"), "Bearer sk-ant-organization": (400, "must include the anthropic-workspace-id header"),
                      "Bearer sk-ant-while-it-is-down": (529, "busy")}.get(self.headers["Authorization"], (200, ""))
        out = json.dumps({"error": {"message": text}}).encode()
        self.send_response(code)
        self.send_header("Content-Length", str(len(out)))
        self.end_headers()
        self.wfile.write(out)

    def do_POST(self):
        self.seen.append((dict(self.headers), json.loads(self.rfile.read(int(self.headers["Content-Length"])))))
        play = self.plays.pop(0)
        if isinstance(play, tuple):
            out = json.dumps({"type": "error", "error": {"type": "x", "message": play[1]}}).encode()
            self.send_response(play[0])
            self.send_header("Content-Length", str(len(out)))
            self.end_headers()
            return self.wfile.write(out)
        self.send_response(200)
        self.end_headers()
        for ev in play:
            self.wfile.write(f"event: {ev['type']}\ndata: {json.dumps(ev)}\n\n".encode())

    def log_message(self, *a):
        pass


ANSWER = {"summary": "One switch", "devices": [{"id": "d1", "kind": "switch"}], "cables": [], "vlans": [], "not_readable": []}


def play(text=None, stop="end_turn"):
    text = json.dumps(ANSWER) if text is None else text
    return [{"type": "message_start", "message": {"usage": {"input_tokens": 100_000, "output_tokens": 1}}}, {"type": "ping"},
            {"type": "content_block_start", "index": 0, "content_block": {"type": "thinking", "thinking": ""}},
            {"type": "content_block_start", "index": 1, "content_block": {"type": "text", "text": ""}},
            *({"type": "content_block_delta", "index": 1, "delta": {"type": "text_delta", "text": text[i:i + 7]}} for i in range(0, len(text), 7)),
            {"type": "message_delta", "delta": {"stop_reason": stop}, "usage": {"output_tokens": 10_000}}, {"type": "message_stop"}]


class WithClaude:
    JPEG = "/9j/4AAQSkZJRg=="

    @classmethod
    def setUpClass(cls):
        cls.fake = server.Server(("127.0.0.1", 0), FakeClaude)
        threading.Thread(target=cls.fake.serve_forever, daemon=True).start()
        cls.was = server.reader.API, server.reader.RETRY_AFTER
        server.reader.API, server.reader.RETRY_AFTER = f"http://127.0.0.1:{cls.fake.server_address[1]}/v1", (0, 0)

    @classmethod
    def tearDownClass(cls):
        server.reader.API, server.reader.RETRY_AFTER = cls.was
        cls.fake.shutdown()
        cls.fake.server_close()

    def setUp(self):
        super().setUp()
        FakeClaude.plays.clear()
        FakeClaude.seen.clear()
        server.reader._jobs.clear()

    def tearDown(self):
        super().tearDown()
        os.environ.pop("RATSNEST_AI_DAILY", None)
        with contextlib.suppress(FileNotFoundError):
            os.remove(os.path.join(tmp.name, "ai-usage.json"))

    def read(self, *plays, who=None, **req):
        FakeClaude.plays[:] = plays
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code, got, _ = call("POST", "/api/read", {"kind": "space", "pictures": [{"data": self.JPEG, "w": 40, "h": 30, "name": "a.jpg"}], **req}, who)
            if code != 202:
                return got
            for _ in range(200):
                now = call("GET", "/api/read/" + got["job"], headers=who)[1]
                if now["state"] != "working":
                    break
                time.sleep(0.02)
        self.log = out.getvalue()
        return now

    def used_key(self):
        return FakeClaude.seen[-1][0]["Authorization"]


class Reading(WithClaude, unittest.TestCase):
    def setUp(self):
        super().setUp()
        server.reader.set_local_key("test-key-not-real")

    def tearDown(self):
        super().tearDown()
        server.reader.set_local_key(None)

    def test_reads_a_picture(self):
        got = self.read(play(), known=["SW-CORE"], hint="the closet")
        self.assertEqual((got["state"], got["result"], got["cost"]), ("done", ANSWER, 0.6))
        body = FakeClaude.seen[0][1]
        self.assertEqual(self.used_key(), "Bearer test-key-not-real")
        self.assertEqual(body["output_config"]["format"]["type"], "json_schema")
        self.assertEqual([c["type"] for c in body["messages"][0]["content"]], ["text", "image", "text"])
        self.assertIn("SW-CORE", body["messages"][0]["content"][-1]["text"])
        self.assertNotIn("test-key-not-real", json.dumps(got) + self.log + json.dumps(call("GET", "/api/me")[1]))

    def test_the_schema_is_one_the_api_takes(self):
        def walk(s):
            if s.get("type") == "object":
                self.assertIs(s["additionalProperties"], False)
                self.assertEqual(sorted(s["required"]), sorted(s["properties"]))
                self.assertFalse({"minimum", "maximum", "nullable"} & set(s))
            for x in [*s.get("properties", {}).values(), *s.get("anyOf", []), *([s["items"]] if "items" in s else [])]:
                walk(x)
        walk(server.reader.SCHEMA)

    def test_the_question_for_somebodys_own_claude(self):
        server.reader.set_local_key(None)      # needs no key
        for kind in ("space", "paper"):
            code, got, _ = call("GET", "/api/question/" + kind)
            schema = json.loads(got["text"].split("JSON Schema:\n")[1])
            self.assertEqual(code, 200)
            self.assertNotIn("{where}", got["text"])
            self.assertNotRegex(got["text"], r"\bbox:|\"box\"|pixel")
            for part in ("devices", "cables"):
                item = schema["properties"][part]["items"]
                self.assertIn("picture", item["required"])
                self.assertEqual(sorted(item["required"]), sorted(item["properties"]))
        self.assertIn("box", server.reader.SCHEMA["properties"]["devices"]["items"]["properties"])      # the API's own is as it was
        for system in server.reader.PROMPTS.values():
            self.assertNotIn("{where}", system)
        self.assertIn("pixel coordinates", server.reader.PROMPTS["space"])
        self.assertEqual(call("GET", "/api/question/x")[0], 400)

    def test_tries_again_when_it_is_worth_it(self):
        self.assertEqual(self.read((529, "busy"), play(stop="schema_enforcement_failed"), play())["state"], "done")
        self.assertEqual(len(FakeClaude.seen), 3)
        self.assertIn("busy", self.read((529, "a"), (500, "b"), (429, "c"))["error"])
        self.assertEqual(self.read([{"type": "error", "error": {"type": "overloaded_error"}}], play())["state"], "done")

    def test_says_what_is_wrong(self):
        for p, words in [((401, "invalid x-api-key"), "API key"), ((400, "Your credit balance is too low"), "credit"), (play(stop="refusal"), "declined"), (play(stop="max_tokens"), "too much")]:
            FakeClaude.seen.clear()
            got = self.read(p)
            self.assertEqual(got["state"], "failed")
            self.assertIn(words, got["error"])
            self.assertEqual(len(FakeClaude.seen), 1)
        self.assertIn("broken", self.read(play("{oops"), play("{oops"), play("{oops"))["error"])

    def test_refuses_what_is_not_a_picture(self):
        for req in ({"pictures": [{"data": "aGVsbG8=", "w": 1, "h": 1}]}, {"pictures": ["x"]}, {"pictures": []}, {"kind": "x"}, {"pdf": "aGVsbG8="}, {"pictures": [{"data": self.JPEG, "w": 1, "h": 1}] * 17}):
            self.assertIn("error", self.read(**req))
        self.assertEqual(FakeClaude.seen, [])

    def test_off_without_a_key(self):
        os.environ["ANTHROPIC_API_KEY"] = "the-stacks-own-key"      # which nobody reads with
        self.addCleanup(os.environ.pop, "ANTHROPIC_API_KEY")
        self.assertEqual(call("DELETE", "/api/me/key")[:2], (200, {"on": False}))
        self.assertEqual(call("GET", "/api/me")[1]["ai"], {"on": False})
        self.assertIn("your own Anthropic API key", self.read()["error"])
        self.assertEqual(FakeClaude.seen, [])

    def test_a_key_is_checked_before_it_is_kept(self):
        for bad, words in (("sk-ant-wrong-000000", "doesn't accept"), ("sk-ant-organization", "single workspace"), ("short", "look like"), ("sk-ant-two\nlines-000000", "look like"), (None, "look like")):
            code, got, _ = call("PUT", "/api/me/key", {"key": bad})
            self.assertEqual(code, 400)
            self.assertIn(words, got["error"])
        self.assertEqual(server.reader.local_key(), "test-key-not-real")
        for good in ("sk-ant-while-it-is-down", " sk-ant-good-1234 "):
            self.assertEqual(call("PUT", "/api/me/key", {"key": good})[1]["ends"], good.strip()[-4:])
            self.assertEqual(server.reader.local_key(), good.strip())

    def test_so_many_a_day(self):
        os.environ["RATSNEST_AI_DAILY"] = "1"
        self.assertEqual(self.read(play())["state"], "done")
        self.assertIn("used up", self.read(play())["error"])
        self.assertEqual(call("GET", "/api/me")[1]["ai"]["left"], 0)

    def test_a_reading_is_only_its_own_persons(self):
        server.reader._jobs["j"] = {"user": "ann", "state": "done", "devices": 0, "cables": 0, "result": {}, "cost": 0, "error": "", "cancelled": False, "at": 0}
        self.assertIsNone(server.reader.look("bob", "j"))
        self.assertEqual(call("GET", "/api/read/j")[0], 404)


class OwnKeys(WithClaude, WithPeople, unittest.TestCase):
    def setUp(self):
        super().setUp()
        _, self.ann = self.join("editor", "ann")
        _, self.bob = self.join("editor", "bob")
        self.assertEqual(call("PUT", "/api/me/key", {"key": "sk-ant-of-ann-aaaa"}, self.ann)[1]["ends"], "aaaa")

    def ai(self, who):
        return call("GET", "/api/me", headers=who)[1]["ai"]

    def test_everybody_reads_with_their_own(self):
        self.assertIn("your own", self.read(play(), who=self.bob)["error"])
        self.assertIn("your own", self.read(play(), who=self.admin)["error"])
        self.assertEqual(FakeClaude.seen, [])
        call("PUT", "/api/me/key", {"key": "sk-ant-of-bob-bbbb"}, self.bob)
        for who, key in ((self.ann, "sk-ant-of-ann-aaaa"), (self.bob, "sk-ant-of-bob-bbbb")):
            self.assertEqual(self.read(play(), who=who)["state"], "done")
            self.assertEqual(self.used_key(), "Bearer " + key)
        accounts.init(tmp.name)      # as after a restart
        self.assertEqual((self.ai(self.ann)["ends"], self.ai(self.bob)["ends"]), ("aaaa", "bbbb"))

    def test_nobody_else_gets_to_see_it(self):
        for who in (self.admin, self.ann, self.bob):
            for path in ("/api/me", "/api/people"):
                self.assertNotIn("sk-ant", json.dumps(call("GET", path, headers=who)[1]))
        self.assertEqual(self.ai(self.bob), {"on": False})
        self.assertEqual(call("PUT", "/api/me/key", {"key": "sk-ant-of-nobody-00"})[0], 401)

    def test_the_daily_limit_is_each_persons_own(self):
        os.environ["RATSNEST_AI_DAILY"] = "1"
        call("PUT", "/api/me/key", {"key": "sk-ant-of-bob-bbbb"}, self.bob)
        self.assertEqual(self.read(play(), who=self.ann)["state"], "done")
        self.assertIn("used up", self.read(play(), who=self.ann)["error"])
        self.assertEqual((self.ai(self.ann)["left"], self.ai(self.bob)["left"]), (0, 1))
        self.assertEqual(self.read(play(), who=self.bob)["state"], "done")

    def test_when_it_goes_away(self):
        call("POST", "/api/me/password", {"old": self.PW, "password": "a new one 123"}, self.ann)
        self.assertTrue(accounts.ai_key("ann"))                    # your own new password keeps it
        call("PUT", "/api/people/ann", {"password": "set by the admin 1"}, self.admin)
        self.assertEqual(accounts.ai_key("ann"), "")               # somebody else's doesn't
        call("PUT", "/api/me/key", {"key": "sk-ant-of-bob-bbbb"}, self.bob)
        call("DELETE", "/api/people/bob", headers=self.admin)
        self.assertFalse(self.ai(self.join("editor", "bob")[1])["on"])
        with open(os.path.join(tmp.name, "accounts.json"), encoding="utf-8") as f:
            self.assertNotIn("sk-ant", f.read())

    def test_somebody_who_may_only_look(self):
        call("PUT", "/api/people/ann", {"role": "viewer"}, self.admin)
        self.assertEqual(call("PUT", "/api/me/key", {"key": "sk-ant-of-ann-cccc"}, self.ann)[0], 403)
        self.assertEqual(call("DELETE", "/api/me/key", headers=self.ann)[1], {"on": False})


if __name__ == "__main__":
    try:
        unittest.main(verbosity=1)
    finally:
        srv.shutdown()
        srv.server_close()
        tmp.cleanup()
