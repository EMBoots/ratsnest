"""The server's own tests, on a spare port with a throwaway data folder. Run: python tests/test_server.py"""
import http.client
import json
import os
import socket
import sys
import tempfile
import threading
import unittest

tmp = tempfile.TemporaryDirectory()
os.environ["RATSNEST_DATA"] = tmp.name
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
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


if __name__ == "__main__":
    try:
        unittest.main(verbosity=1)
    finally:
        srv.shutdown()
        srv.server_close()
        tmp.cleanup()
