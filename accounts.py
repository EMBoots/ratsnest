"""Accounts, invite links and sign-ins (hosted mode only). Same approach as Peeg: scrypt password hashes, sign-in tokens and invite
links stored only as hashes, wrong passwords slowed down.

  data/accounts.json   {"users": {name: {password, role, display, created, ai_key?}}, "invites": {hash: {id, by, role, note, expires}}}
  data/sessions.json   {hash: {user, expires, seen}}

Both files are read once at start and kept in memory; every change is written straight away.

ai_key is that person's own Anthropic API key. It has to be sent to Anthropic, so unlike a password it can't be kept as a hash: whoever can
read the data folder can read it. It never goes to a browser, and it goes away with the account.
"""
import hashlib
import hmac
import json
import os
import re
import secrets
import threading
import time

ROLES = {"admin": "Admin", "editor": "Can edit", "viewer": "Can look"}
NAME_RE = re.compile(r"[a-z0-9][a-z0-9_.-]{1,31}")
MIN_PASSWORD, MAX_PASSWORD = 10, 200
SESSION_DAYS, INVITE_DAYS = 30, 7

_lock = threading.RLock()
_hashing = threading.BoundedSemaphore(3)      # each hash takes 16 MB for a moment; a flood of sign-ins waits its turn
_folder = "data"
_acc = {"users": {}, "invites": {}}
_ses = {}
_fails = {}
setup_code = None


class Refused(Exception):
    pass


def init(folder):
    global _folder, _acc, _ses, setup_code
    _folder = folder
    _acc = {"users": {}, "invites": {}, **_read("accounts.json")}
    _ses = _read("sessions.json")
    _fails.clear()
    setup_code = None
    if not _acc["users"]:
        raw = "".join(secrets.choice("ABCDEFGHJKLMNPQRSTUVWXYZ23456789") for _ in range(8))
        setup_code = raw[:4] + "-" + raw[4:]


def _read(name):
    """A missing file is a fresh start. A damaged one is an error: carrying on would offer first-time setup to whoever came by."""
    try:
        with open(os.path.join(_folder, name), encoding="utf-8") as f:
            return json.load(f)
    except FileNotFoundError:
        return {}


def _write(name, value):
    path = os.path.join(_folder, name)
    fd = os.open(path + ".part", os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with open(fd, "w", encoding="utf-8") as f:
        json.dump(value, f, indent=1)
        f.flush()
        os.fsync(f.fileno())
    os.replace(path + ".part", path)


def _save():
    _write("accounts.json", _acc)


def _token_hash(token):
    return hashlib.sha256(str(token or "").encode("utf-8", "replace")).hexdigest()


# ------------------------------------------------------------------ passwords
def _hash(password, salt=None):
    salt = salt or secrets.token_bytes(16)
    with _hashing:
        h = hashlib.scrypt(password.encode("utf-8", "replace"), salt=salt, n=2 ** 14, r=8, p=1, dklen=32)
    return {"salt": salt.hex(), "hash": h.hex()}


_NOBODY = _hash("nobody")


def clean_name(name):
    return str(name or "").strip().lower()


def check_password(password):
    if not isinstance(password, str) or len(password) < MIN_PASSWORD:
        raise Refused(f"The password needs at least {MIN_PASSWORD} characters")
    if len(password) > MAX_PASSWORD:
        raise Refused("That password is too long")
    return password


def verify(name, password):
    rec = _acc["users"].get(clean_name(name))
    if not isinstance(password, str) or len(password) > MAX_PASSWORD:
        password, rec = "", None
    stored = rec["password"] if rec else _NOBODY      # the same work for a name nobody has, so timing doesn't tell them apart
    good = hmac.compare_digest(_hash(password, bytes.fromhex(stored["salt"]))["hash"], stored["hash"])
    return good and rec is not None


# ------------------------------------------------------------------ people
def has_users():
    return bool(_acc["users"])


def role(name):
    return _acc["users"].get(name, {}).get("role")


def me(name):
    u = _acc["users"][name]
    return {"user": name, "display": u["display"], "role": u["role"]}


def people():
    seen = {}
    for s in list(_ses.values()):
        seen[s["user"]] = max(seen.get(s["user"], 0), s["seen"])
    return sorted(({**me(n), "created": u["created"], "seen": int(seen.get(n, 0))} for n, u in list(_acc["users"].items())), key=lambda u: u["user"])


def _create(name, password, new_role, display=""):
    name = clean_name(name)
    if not NAME_RE.fullmatch(name):
        raise Refused("User names have 2 to 32 letters, numbers, dots, dashes or underscores")
    if new_role not in ROLES:
        raise Refused("There's no such role")
    rec = {"password": _hash(check_password(password)), "role": new_role, "display": " ".join(str(display or "").split())[:40] or name, "created": int(time.time())}
    with _lock:
        if name in _acc["users"]:
            raise Refused("Somebody already has that user name")
        _acc["users"][name] = rec
        _save()
    return name


def first_admin(name, password, display=""):
    """the first account, from the setup page or the stack's environment variables"""
    global setup_code
    with _lock:
        if has_users():
            raise Refused("This Ratsnest is already set up. Sign in instead")
        name = _create(name, password, "admin", display)
        setup_code = None
    return name


def right_setup_code(code):
    return setup_code is not None and hmac.compare_digest(str(code or "").strip().upper().encode(), setup_code.encode())


def set_password(name, password):
    with _lock:
        if name not in _acc["users"]:
            raise Refused("There's nobody with that name")
        _acc["users"][name]["password"] = _hash(check_password(password))
        _save()
        end_all(name)


def ai_key(name):
    return _acc["users"].get(name, {}).get("ai_key") or ""


def set_ai_key(name, key):
    """None takes it out"""
    with _lock:
        if name not in _acc["users"]:
            raise Refused("There's nobody with that name")
        rec = _acc["users"][name]
        if key:
            rec["ai_key"] = key
        elif not rec.pop("ai_key", None):
            return
        _save()


def _other_admins(name):
    return any(u["role"] == "admin" for n, u in _acc["users"].items() if n != name)


def set_role(name, new_role):
    with _lock:
        if name not in _acc["users"] or new_role not in ROLES:
            raise Refused("There's nobody with that name, or no such role")
        if new_role != "admin" and not _other_admins(name):
            raise Refused("Somebody has to stay admin")
        _acc["users"][name]["role"] = new_role
        _save()


def remove(name):
    with _lock:
        if name not in _acc["users"]:
            raise Refused("There's nobody with that name")
        if not _other_admins(name):
            raise Refused("Somebody has to stay admin")
        del _acc["users"][name]
        _save()
        end_all(name)


# ------------------------------------------------------------------ invite links
def invite(by, new_role, note=""):
    """-> the link's token. It's shown once; only its hash is kept."""
    if new_role not in ROLES:
        raise Refused("There's no such role")
    token = secrets.token_urlsafe(24)
    with _lock:
        for k in [k for k, v in _acc["invites"].items() if v["expires"] < time.time()]:
            del _acc["invites"][k]
        _acc["invites"][_token_hash(token)] = {"id": secrets.token_hex(5), "by": by, "role": new_role, "note": " ".join(str(note or "").split())[:80], "expires": int(time.time() + INVITE_DAYS * 86400)}
        _save()
    return token


def invites():
    return sorted((dict(v) for v in list(_acc["invites"].values()) if v["expires"] > time.time()), key=lambda v: v["expires"])


def withdraw(iid):
    with _lock:
        for k in [k for k, v in _acc["invites"].items() if v["id"] == iid]:
            del _acc["invites"][k]
        _save()


def open_invite(token):
    rec = _acc["invites"].get(_token_hash(token))
    if not rec or rec["expires"] < time.time():
        raise Refused("This invite link doesn't work any more: it was used, withdrawn or ran out. Ask for a new one")
    return rec


def accept(token, name, password, display=""):
    with _lock:
        name = _create(name, password, open_invite(token)["role"], display)
        del _acc["invites"][_token_hash(token)]
        _save()
    return name


# ------------------------------------------------------------------ sign-ins
def start_session(name):
    token, now = secrets.token_urlsafe(32), time.time()
    with _lock:
        for k in [k for k, v in _ses.items() if v["expires"] < now]:
            del _ses[k]
        _ses[_token_hash(token)] = {"user": name, "expires": now + SESSION_DAYS * 86400, "seen": now}
        _write("sessions.json", _ses)
    return token


def session_user(token):
    rec, now = _ses.get(_token_hash(token)) if token else None, time.time()
    if not rec or rec["expires"] < now or rec["user"] not in _acc["users"]:
        return None
    if now - rec["seen"] > 3600:      # stay signed in while it's used; written at most once an hour
        with _lock:
            rec["seen"], rec["expires"] = now, now + SESSION_DAYS * 86400
            _write("sessions.json", _ses)
    return rec["user"]


def end_session(token):
    with _lock:
        if _ses.pop(_token_hash(token), None):
            _write("sessions.json", _ses)


def end_all(name):
    with _lock:
        for k in [k for k, v in _ses.items() if v["user"] == name]:
            del _ses[k]
        _write("sessions.json", _ses)


# ------------------------------------------------------------------ slowing down guesses (in memory)
def wait_for(*keys):
    """seconds until any of these may try again"""
    return max([0] + [int(_fails[k][1] - time.time()) + 1 for k in keys if k in _fails and _fails[k][1] > time.time()])


def failed(*keys):
    """five free tries, then 30 s, doubling: up to 15 minutes for an address, but one minute for a name, so nobody can lock another out"""
    now = time.time()
    with _lock:
        if len(_fails) > 10000:
            for k in [k for k, v in _fails.items() if v[2] < now - 3600]:
                del _fails[k]
        for k in keys:
            n = _fails.get(k, (0, 0, 0))[0] + 1
            most = 60 if k.startswith("name:") else 900
            _fails[k] = (n, now + (0 if n < 5 else min(most, 30 * 2 ** min(n - 5, 10))), now)


def succeeded(*keys):
    for k in keys:
        _fails.pop(k, None)
