"""The control center on this computer: a small server that shows the project's page and runs its clicks, and the wait
that brings a click to the chat. Started by control.py (open, serve, wait). Nothing leaves this machine.

  .team/control/server.json   {pid, port, token, build}; port and token stay the same, so an open tab finds the next server
  .team/control/main.json     {session, pid, at}: the chat that takes the clicks; pid = its running `wait`, null = it is at work
  .team/control/inbox/        briefs of clicks no chat has taken yet, one file each

A click on the board or git (status, merge, cancel) is done by the server. One that needs Claude (start, fix, work,
triage) becomes a brief in the inbox: `wait` prints it and ends, and the end of a background command wakes the chat.
"""
import hashlib
import http.client
import json
import os
import secrets
import signal
import subprocess
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from os.path import abspath, dirname, exists, join
from socketserver import TCPServer
from urllib.parse import parse_qs, urlsplit

HERE = dirname(abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)
import control as ct  # noqa: E402
from team_state import OPTIONS_PAGE, dumps, get, iso, ms_of, now_ms, pretty, read_text, write_aside  # noqa: E402

CLI, PAGE = join(HERE, 'control.py'), join(HERE, '..', 'assets', 'control.html')
_SOURCES = [CLI, abspath(__file__), PAGE, join(HERE, '..', '..', '..', 'tools', 'team_state.py'), join(HERE, '..', '..', 'triage-board', 'scripts', 'triage_board.py')]
HOUR = 3600  # seconds, like every time here
LOCAL = '127.0.0.1'


def _sha(s, n):
    return hashlib.sha256(s.encode()).hexdigest()[:n]


def _read(f):
    try:
        return json.loads(read_text(f))
    except (OSError, ValueError):
        return None


def _drop(f):
    try:
        os.unlink(f)
        return True
    except OSError:
        return False


def _put(f, x):
    write_aside(f, dumps(x), private=True)


def _at(team, name):
    return join(ct.own(team), name)


def _build():
    """Changes with the plugin's files: an update replaces a running server."""
    return _sha(','.join(f'{f}{os.stat(f).st_mtime_ns}' for f in _SOURCES), 12)


# ---- the designer's page of styles, while the user has not picked one ----
def _design(team):
    """The newest one, of this checkout or a worktree. It has an address of its own that does not give away the hub's key."""
    pages = [join(x, 'work', OPTIONS_PAGE) for x in [team, *[w['there'] for w in ct.trees(team)]]]
    return max(filter(exists, pages), key=lambda f: os.stat(f).st_mtime, default=None)


def _design_key(token):
    return _sha(f'design {token}', 24)


# ---- the inbox ----
def _inbox(team):
    d = _at(team, 'inbox')
    os.makedirs(d, exist_ok=True)
    return sorted((e.path for e in os.scandir(d) if e.name.endswith('.json')), key=lambda f: (os.stat(f).st_mtime if exists(f) else 0, f))


def _take(team):
    """Whoever removes the file has the brief: two waits never both get it."""
    return [x for x, f in [(_read(f), f) for f in _inbox(team)] if x and _drop(f)]


def _hand(team, results):
    """The briefs of these clicks go to the inbox."""
    for x in results:
        if x.get('brief'):
            _put(join(_at(team, 'inbox'), f"{x['id']}.json"), {'command': x['id'], 'action': x['action'], **x['brief']})


# ---- the chat that takes the clicks ----
def link(team):
    """waiting = its `wait` runs; busy = it took a click and works on it; none = a click stays in the inbox."""
    m = _read(_at(team, 'main.json'))
    if not m:
        return 'none'
    return 'waiting' if ct.alive(m.get('pid')) else 'busy' if now_ms() - ms_of(m['at']) < 2 * HOUR * 1000 else 'none'


def adrift(cwd, session):
    """This chat holds the page and its wait is over: the Stop hook sends it back to wait again."""
    team = ct.main_team(cwd) if session else None
    if not team or not exists(join(team, 'control', 'main.json')):
        return False
    return get(_read(_at(team, 'main.json')), 'session') == session and link(team) == 'busy'


def wait(team, minutes=115, every=0.4):
    f, me, parent, until = _at(team, 'main.json'), os.getpid(), os.getppid(), time.time() + minutes * 60
    session = os.environ.get('CLAUDE_CODE_SESSION_ID') or None
    _put(f, {'session': session, 'pid': me, 'at': iso()})
    mine = lambda: get(_read(f), 'pid') == me

    def leave():
        if mine():
            _drop(f)

    def stopped(*_):
        leave()
        os._exit(0)
    for name in ('SIGTERM', 'SIGINT', 'SIGHUP'):
        if hasattr(signal, name):
            signal.signal(getattr(signal, name), stopped)
    while True:
        if not mine():
            return 'another wait took over the page: do nothing, do not wait again'
        got = _take(team)
        if got:
            _put(f, {'session': session, 'pid': None, 'at': iso()})
            return f'the user clicked on the hub; carry these out (control-center Method 2), then wait again:\n{pretty(got)}'
        if os.getppid() != parent:  # the chat is gone
            leave()
            return ''
        if time.time() > until:
            leave()
            return f'no click for {minutes:g} minutes: the page is let go. Say nothing and do not wait again; the next pipeline or /technical-team:control does.'
        time.sleep(every)


# ---- the server ----
_HEADERS = {'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff', 'cross-origin-resource-policy': 'same-origin'}
_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; {}; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"


class Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = os.name != 'nt'  # there it would let two servers share the port

    def __init__(self, team, idle=2 * HOUR):
        self.team, self.idle, self.build = team, idle, _build()
        old = _read(_at(team, 'server.json')) or {}
        self.token = old.get('token') or secrets.token_urlsafe(18)
        self.last, self.running, self.seen, self.lock, self.count = time.time(), 0, None, threading.Lock(), threading.Lock()
        try:
            super().__init__((LOCAL, old.get('port') or 0), Handler)
        except OSError:
            super().__init__((LOCAL, 0), Handler)
        self.url = f'http://localhost:{self.port}/{self.token}/'

    def server_bind(self):
        TCPServer.server_bind(self)  # HTTPServer's own looks up the host's name, which can take seconds
        self.server_name, self.port = LOCAL, self.server_address[1]

    def handle_error(self, request, address):
        pass  # the page went away in the middle of an answer

    def data(self):
        """What the page shows, read again at most every 0.7 s: (body, tag)."""
        with self.lock:
            if not self.seen or time.time() - self.seen[0] > 0.7:
                team = self.team
                body = dumps({**ct.snapshot(team), 'main': link(team), 'waiting': len(_inbox(team)), 'design': f'/{_design_key(self.token)}/' if _design(team) else None})
                self.seen = time.time(), body, f'"{_sha(body, 20)}"'
            return self.seen[1:]

    def click(self, c):
        if not isinstance(c, dict):
            raise ValueError('a click is an object')
        with self.count:
            self.running += 1
        try:
            r = ct.dispatch(self.team, c, 'page')
            if c.get('action') == 'reject':
                _drop(join(_at(self.team, 'inbox'), f"{get(c, 'args', 'cmd')}.json"))
            _hand(self.team, [r, *ct.freed(self.team)])
            return {**{k: v for k, v in r.items() if k != 'brief'}, 'main': link(self.team)}
        finally:
            with self.count:
                self.running -= 1
            self.seen, self.last = None, time.time()

    def stop(self):
        threading.Thread(target=self.shutdown, daemon=True).start()

    def watch(self, every=15):
        """A batch the user queued starts when its blocker is merged, also when that was done in the chat; a page nobody uses goes away."""
        while True:
            time.sleep(every)
            try:
                if not exists(self.team) or (not self.running and link(self.team) != 'waiting' and time.time() - self.last > self.idle):
                    return self.stop()
                _hand(self.team, ct.freed(self.team))
            except Exception:
                pass  # tried again next time


class Handler(BaseHTTPRequestHandler):
    protocol_version, timeout = 'HTTP/1.1', 120

    def log_message(self, *_):
        pass

    def send(self, code, body='', kind='application/json', **more):
        data = body.encode()
        self.send_response(code)
        for k, v in {**_HEADERS, 'content-type': f'{kind}; charset=utf-8', **more}.items():
            self.send_header(k.replace('_', '-'), v)
        if code != 304:
            self.send_header('content-length', str(len(data)))
        self.end_headers()
        if code != 304:
            self.wfile.write(data)

    def answer(self, reply):
        try:
            reply()
        except (ConnectionError, TimeoutError):
            self.close_connection = True
        except Exception as e:
            self.close_connection = True
            self.send(400, dumps({'state': 'failed', 'note': str(e) or type(e).__name__}), connection='close')

    def do_GET(self):
        self.answer(self.get)

    def do_POST(self):
        self.answer(self.post)

    def refuse(self):
        self.close_connection = True  # a body may be left unread
        self.send(404, '{}', connection='close')

    def place(self):
        """Only this computer, by its own name (a foreign name that points here is refused): (hosts, key, what)."""
        srv = self.server
        hosts, parts = [f'{LOCAL}:{srv.port}', f'localhost:{srv.port}'], [*urlsplit(self.path).path.split('/'), '', '']
        return hosts, parts[1] if self.headers.get('host') in hosts else None, parts[2]

    def get(self):
        srv = self.server
        _, key, what = self.place()
        if key == _design_key(srv.token) and not what:
            f = _design(srv.team)
            if not f:
                return self.send(404, 'No styles to choose from: one was picked, or none is made yet.', 'text/plain')
            return self.send(200, read_text(f), 'text/html', content_security_policy=_CSP.format('font-src data:'))
        if key != srv.token:
            return self.refuse()
        srv.last = time.time()
        if what == 'ping':
            return self.send(200, dumps({'pid': os.getpid(), 'build': srv.build}))
        if what == 'data':
            body, tag = srv.data()
            return self.send(304) if self.headers.get('if-none-match') == tag else self.send(200, body, etag=tag)
        if what == 'doc':
            return self.send(200, dumps(ct.read_doc(srv.team, parse_qs(urlsplit(self.path).query).get('path', [''])[0])))
        if what:
            return self.refuse()
        if not urlsplit(self.path).path.endswith('/'):
            return self.send(302, location=f'/{srv.token}/')
        return self.send(200, read_text(PAGE), 'text/html', content_security_policy=_CSP.format("connect-src 'self'"))

    def post(self):
        """Only with the token, and a click only from the page itself."""
        srv = self.server
        hosts, key, what = self.place()
        from_page = self.headers.get('origin') in [f'http://{h}' for h in hosts] and (self.headers.get('content-type') or '').split(';')[0].strip() == 'application/json'
        if key != srv.token or not from_page:
            return self.refuse()
        srv.last, size = time.time(), int(self.headers.get('content-length') or 0)
        if not 0 <= size <= 65536:
            self.close_connection = True
            return self.send(413, '{}', connection='close')
        text = self.rfile.read(size)
        if what == 'do':
            return self.send(200, dumps(srv.click(json.loads(text))))
        if what == 'stop' and not srv.running:
            self.send(200, '{}')
            return srv.stop()
        return self.refuse()


def serve(team):
    """The server, in this process, until it is stopped or idle."""
    srv = Server(team)
    _put(_at(team, 'server.json'), {'pid': os.getpid(), 'port': srv.port, 'token': srv.token, 'build': srv.build})
    try:
        ct.trim(team)
    except Exception:
        pass  # the log only stays long
    threading.Thread(target=srv.watch, daemon=True).start()
    print(srv.url, flush=True)
    srv.serve_forever()


def _call(s, what, post=False):
    """The running server's answer, or None."""
    c = http.client.HTTPConnection(LOCAL, s['port'], timeout=3)
    try:
        if post:
            c.request('POST', f"/{s['token']}/{what}", '{}', {'origin': f"http://{LOCAL}:{s['port']}", 'content-type': 'application/json'})
        else:
            c.request('GET', f"/{s['token']}/{what}")
        r = c.getresponse()
        return json.loads(r.read()) if r.status == 200 else None
    except (OSError, ValueError, http.client.HTTPException):
        return None
    finally:
        c.close()


def _spawn(team):
    """The server in a process of its own that outlives this one."""
    apart = {'creationflags': 0x00000008 | 0x00000200} if os.name == 'nt' else {'start_new_session': True}  # DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP
    subprocess.Popen([sys.executable, CLI, 'serve', '--team', team], cwd=dirname(team), stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, **apart)


def open_page(team):
    """The running server, or a new one: after an update of the plugin the old one is replaced (never in the middle of a merge)."""
    if os.environ.get('CLAUDE_CODE_REMOTE') == 'true':
        return "hub: not here. This session runs in the cloud, and the page lives on the user's own computer. Carry on without it, do not wait."
    now = lambda: _read(_at(team, 'server.json'))
    free = ct.claim(team, 'server')
    try:
        s = now()
        up = _call(s, 'ping') if s else None
        if free and (up is None or (up.get('build') != _build() and _call(s, 'stop', post=True) is not None)):
            for _ in range(20):
                if up is None or _call(s, 'ping') is None:
                    break
                time.sleep(0.1)
            _spawn(team)
        for _ in range(60):
            s = now()
            if s and _call(s, 'ping') is not None:
                url, left = f"http://localhost:{s['port']}", len(_inbox(team))
                return (f"hub: {url}/{s['token']}/\nchat: {link(team)}{f', {left} click(s) not taken yet' if left else ''}"
                        + (f"\ndesign: {url}/{_design_key(s['token'])}/" if _design(team) else ''))
            time.sleep(0.1)
        raise RuntimeError('the hub did not start: run `serve` in the foreground to see why')
    finally:
        if free:
            free()
