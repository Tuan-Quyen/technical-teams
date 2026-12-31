#!/usr/bin/env python3
"""The control center's runtime: runs what the user clicks on the project's page on the board and git, checks that it
took effect, and keeps the log. The page and the link to the chat are hub.py. Work for agents is not started here:
`start`, `fix`, `work` and `triage` hand the Main Session (the chat the user is in) a ready brief. No model runs here.

  .team/control/events.jsonl  append-only (`trim` drops the oldest): every command with its states, every batch result and finding. A command's
                              state is folded from it; nothing else stores it. Local, git-ignored.
  .team/control/config.json   checks (command run before a merge is committed), deny, lang
The board stays in .team/stories, backlog.json and triage/board.json: written only through team_state.py and triage_board.py.

Usage: python3 control.py <cmd> [--team <.team>]
  open [--lang vi|en]              the project's page: starts its server when none runs, prints the address
  wait                             ends when the user clicked something for the chat, and prints it (run in the background)
  report <B> <file> [--branch <b>] a batch session's last message: its results and findings go on the board
  do '{"action":…,"args":{…}}'     one command; --asked = the user asked for it in the chat, else it waits for their word
  checks <command>                 what runs before a merge is committed ('' = nothing), as the user said
  status | log [<n>]               what runs, what waits for the user | the last events
"""
import hashlib
import json
import os
import re
import subprocess
import sys
import threading
import time
import uuid
from os.path import abspath, basename, dirname, exists, join, realpath

SELF = abspath(__file__)
_PLUGIN = dirname(dirname(dirname(dirname(SELF))))
sys.path[:0] = [join(_PLUGIN, 'tools'), join(_PLUGIN, 'skills', 'triage-board', 'scripts')]
import team_state as ts  # noqa: E402
import triage_board as tb  # noqa: E402
from team_state import arr, dumps, get, iso, now_ms, pick  # noqa: E402
from triage_board import ACTIVE, fail  # noqa: E402


def digest(s):
    return hashlib.sha256(str(s).encode()).hexdigest()[:16]


def clip(s, n=400):
    x = str(s or '').strip()
    return f'{x[:n]}…' if len(x) > n else x


# ---- places ----
def git(cwd, *args):
    """git's output, or None when it fails."""
    try:
        return ts.run_git(args, cwd, 15).strip()
    except Exception:
        return None


def root(team):
    return dirname(abspath(team))


def _dir(team, *path):
    return join(team, 'control', *path)


def main_team(cwd):
    """The project's own .team/, also when asked from a batch's worktree."""
    listed = tb.worktrees(git(cwd, 'worktree', 'list', '--porcelain'))
    main = join(listed[0][0], git(cwd, 'rev-parse', '--show-prefix') or '', '.team') if listed else None
    here = join(cwd, '.team')
    return main if main and exists(main) else here if exists(here) else None


def _read_json(f, default):
    try:
        return json.loads(ts.read_text(f))
    except (OSError, ValueError):
        return default


def own(team):
    """The folder, made with its ignore file before anything is written there: the config, the log and the page's key stay on this machine."""
    os.makedirs(_dir(team), exist_ok=True)
    if not exists(_dir(team, '.gitignore')):
        ts.write_text(_dir(team, '.gitignore'), '*\n')
    return _dir(team)


def config(team):
    return {'checks': '', 'deny': [], **_read_json(_dir(team, 'config.json'), {})}


def set_config(team, **patch):
    own(team)
    ts.write_json(_dir(team, 'config.json'), {**_read_json(_dir(team, 'config.json'), {}), **patch})


def lang_of(team):
    return config(team).get('lang') or get(tb.load_triage(team), 'lang') or 'en'


def say(team):
    vi = lang_of(team) == 'vi'
    return lambda in_vi, in_en: in_vi if vi else in_en


# ---- the log ----
def _log_file(team):
    return _dir(team, 'events.jsonl')


def log(team, e):
    own(team)
    ts.with_lock(team, lambda: ts.append_text(_log_file(team), dumps({'at': iso(), **e}) + '\n'))  # never while `trim` rewrites the file


def events(team):
    if not exists(_log_file(team)):
        return []
    out = []
    for line in ts.read_text(_log_file(team)).split('\n'):
        try:
            out += [json.loads(line)] if line else []
        except ValueError:
            pass  # a half-written last line
    return out


# handed: the Main Session has the brief; it is done when the board shows the work began.
OPEN_CMD = ['running', 'awaiting', 'handed']


def commands(evs):
    """Command ID → its last state, folded from its events."""
    out = {}
    for e in evs:
        if e.get('kind') == 'cmd':
            was = out.get(e['id'], {})
            out[e['id']] = {**was, **e, 'first': was.get('first') or e.get('at')}
    return out


def trim(team, keep=2000):
    """Run when the hub starts: a log grown past twice `keep` keeps its last `keep` lines, plus every line of a command or of
    a finding that is still open or that those last lines name."""
    id_of = lambda e: e.get('id') if e.get('kind') == 'cmd' else e.get('key') if e.get('type') in ('found', 'seen') else None

    def go():
        evs = events(team)
        if len(evs) <= 2 * keep:
            return 0
        seen = {e.get('key') for e in evs if e.get('type') == 'seen'}
        stay = {id_of(e) for e in evs[-keep:]}
        stay |= {c['id'] for c in commands(evs).values() if c.get('state') in OPEN_CMD}
        stay |= {e.get('key') for e in evs if e.get('type') == 'found' and e.get('key') not in seen}
        stay.discard(None)
        left = [e for n, e in enumerate(evs) if n >= len(evs) - keep or id_of(e) in stay]
        ts.write_aside(_log_file(team), ''.join(dumps(e) + '\n' for e in left))
        return len(evs) - len(left)
    return ts.with_lock(team, go)


def enter(team, e, was=None):
    """Logs a command's next state only if it is still in the state the caller saw (None = never seen), in one step:
    of two callers with one ID, the second gets what the first logged and does nothing."""
    def go():
        now = commands(events(team)).get(e['id'])
        if get(now, 'state') != was:
            return now
        log(team, e)
        return None
    return ts.with_lock(team, go)


def _alive_windows(pid):
    import ctypes
    kernel = ctypes.windll.kernel32
    handle, code = kernel.OpenProcess(0x1000, False, pid), ctypes.c_ulong()  # PROCESS_QUERY_LIMITED_INFORMATION
    if not handle:
        return kernel.GetLastError() == 5  # access denied: it is there
    kernel.GetExitCodeProcess(handle, ctypes.byref(code))
    kernel.CloseHandle(handle)
    return code.value == 259  # STILL_ACTIVE


def alive(pid):
    if not ts.is_int(pid) or pid <= 0:
        return False
    if os.name == 'nt':
        return _alive_windows(pid)  # os.kill would end it there
    try:
        os.kill(pid, 0)
        return True
    except PermissionError:
        return True
    except (OSError, OverflowError):
        return False


def _pid_in(f):
    try:
        return int(ts.read_text(f) or 0)
    except (OSError, ValueError):
        return 0


def claim(team, name):
    """One process at a time on `name`; a lock whose process is gone is taken over. Returns what frees it, or None."""
    d = _dir(team, 'locks', name)
    os.makedirs(dirname(d), exist_ok=True)

    def free():
        try:
            os.rmdir(d)
        except OSError:
            pass  # gone
    for _ in range(2):
        try:
            os.mkdir(d)
            ts.write_text(f'{d}.pid', str(os.getpid()))
            return free
        except FileExistsError:
            pid = _pid_in(f'{d}.pid')
            try:
                age = now_ms() - os.stat(d).st_mtime * 1000
            except OSError:
                age = 0
            if age < 2000 or alive(pid):
                return None
            free()
    return None


# A merge waits for the project's checks: the board stays as it is until then, or a failed merge could not be undone.
def merging(team):
    d = _dir(team, 'locks', 'merge')
    return exists(d) and alive(_pid_in(f'{d}.pid'))


MEANWHILE = ['seen', 'work', 'triage', 'merge']  # these write no board file; a second merge says so itself


def run(cmd, cwd, minutes=1):
    """The command's output; it raises what the command said when it fails."""
    try:
        r = subprocess.run(cmd, cwd=cwd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, encoding='utf-8', errors='replace', timeout=minutes * 60)
    except FileNotFoundError:
        fail(f'{cmd[0]}: not found on PATH')
    except subprocess.TimeoutExpired:
        fail(f'{cmd[0]}: not over after {minutes} minutes')
    return r.stdout + r.stderr if r.returncode == 0 else fail(clip(r.stderr or r.stdout or f'{cmd[0]}: exit {r.returncode}'))


# ---- docs: Markdown of .team/ and docs/, never a generated view ----
_DOC_SKIP = re.compile(r'\.team/(TASKS|ISSUES)\.md\Z|\.team/(control|triage)/')


def _mtime(f):
    return iso(os.stat(f).st_mtime * 1000)


def docs(team):
    base, out = root(team), []

    def walk(rel, depth):
        if depth > 5 or len(out) >= 500:
            return
        try:
            entries = list(os.scandir(join(base, rel)))
        except OSError:
            return
        for e in entries:
            r = f'{rel}/{e.name}'
            if e.is_dir(follow_symlinks=False) and not e.name.startswith('.') and e.name != 'node_modules':
                walk(r, depth + 1)
            elif e.is_file(follow_symlinks=False) and e.name.lower().endswith('.md') and not _DOC_SKIP.match(r):
                out.append({'path': r, 'at': _mtime(join(base, r))})
    walk('.team', 0)
    walk('docs', 0)
    out += [{'path': f, 'at': _mtime(join(base, f))} for f in ('README.md', 'CLAUDE.md') if exists(join(base, f))]
    return sorted(out, key=lambda d: (d['path'].lower(), d['path']))


def read_doc(team, path):
    if all(d['path'] != path for d in docs(team)):
        fail(f'{path}: not a document of this project')
    f = join(root(team), path)
    if not realpath(f).startswith(realpath(root(team)) + os.sep):
        fail(f'{path}: outside the project')
    return {'path': path, 'text': ts.read_text(f)}


# ---- the board ----
def board(team, *line):
    return ts.with_lock(team, lambda: tb.execute(team, list(line)))


def batch_of(team, bid):
    """The triage board, the batch as stored, and as the page shows it."""
    t = tb.load_triage(team) or fail('no batches yet')
    return t, tb.batch(t, bid), next(b for b in tb.view(team, t)['batches'] if b['id'] == bid)


def _run_state(b):
    return get(b, 'run', 'state')


def trees(team):
    """The .team/ of the project's other worktrees. A linked one is the main board itself."""
    sub, out = git(root(team), 'rev-parse', '--show-prefix') or '', []
    for at, branch in tb.worktrees(git(root(team), 'worktree', 'list', '--porcelain'))[1:]:
        there = join(at, sub, basename(abspath(team)))
        if exists(there) and realpath(there) != realpath(team):
            out.append({'at': at, 'there': there, 'branch': branch or basename(at)})
    return out


def _tree_stories(team):
    """The stories another worktree of this project added or changed since it left the main checkout. The rest there are
    only its copies of the main board."""
    out, head = [], git(root(team), 'rev-parse', 'HEAD')
    for w in trees(team):
        d = join(w['there'], 'stories')
        if not exists(d):
            continue
        base = git(w['at'], 'merge-base', 'HEAD', head) if head else None
        changed = git(d, 'diff', '--name-only', '--relative', base, '--', '.') if base else None
        names = f"{changed or ''}\n{git(d, 'ls-files', '--others', '--', '.') or ''}".split('\n')
        out += [{'team': w['there'], 'batch': None, 'branch': w['branch'], 's': x['data']} for x in ts.read_board(w['there'])['stories'] if x['data'] and basename(x['file']) in names]
    return out


def stories(team):
    """Every story by key, with the .team/ that holds it: one worked on in a worktree is there."""
    at = {x['data']['key']: {'team': team, 'batch': None, 'branch': None, 's': x['data']} for x in ts.read_board(team)['stories'] if x['data']}
    batches = arr(get(tb.load_triage(team), 'batches'))
    theirs = [get(b, 'run', 'branch') for b in batches]
    for x in _tree_stories(team):
        key = x['s']['key']
        if x['branch'] not in theirs and (key not in at or ts.story_status(at[key]['s']) != 'done'):
            at[key] = x
    for b in batches:
        there = tb.worktree_team(team, b['run']['branch']) if _run_state(b) in ACTIVE and b['run'].get('branch') else None
        if there and exists(there):
            for s in (x['data'] for x in ts.read_board(there)['stories']):
                if s and any(i['id'] in b['issues'] for i in arr(s.get('issues'))):
                    at[s['key']] = {'team': there, 'batch': b['id'], 'branch': None, 's': s}
    return at


def handed(team, action, key=None, value=None):
    """The command of this kind the Main Session holds already."""
    same = lambda c: c['action'] == action or (action == 'start' and c['action'] == 'fix')
    return next((c for c in commands(events(team)).values() if c['state'] == 'handed' and same(c) and (key is None or get(c, 'args', key) == value)), None)


def _start_batch(team, bid):
    """The brief is written by triage_board.py; the Main Session opens the batch's session with it."""
    T, v = say(team), batch_of(team, bid)[2]
    if handed(team, 'start', 'batch', bid):
        fail(T(f'{bid} đã giao, đang chờ mở session', f'{bid} is handed over already and waits for its session'))
    if v['state'] not in ('ready', 'blocked') and not v['retry']:
        fail(T(f"{bid} đang ở trạng thái {v['state']}, không chạy lại", f"{bid} is {v['state']}: not started"))
    out = board(team, 'run', bid)
    brief = next((x for x in out if x.startswith('[')), None)
    if brief is None:
        return {'note': T(f'{bid} sẽ được giao khi hết bị chặn', f'{bid} is handed over when nothing blocks it')}
    warn = [x for x in out if x.startswith('warning')]
    return {'state': 'handed', 'note': '. '.join([T(f'Đã giao {bid} cho Main Session, chờ mở session', f'The Main Session has {bid}; its session is not open yet'), *warn]), 'brief': json.loads(brief)[0]}


def _fix_issue(team, iid):
    """One issue on its own is a batch of one: the same brief, report and merge."""
    T, i = say(team), tb.issues_of(team).get(iid) or fail(f'{iid}: no such issue')
    if i.get('story'):
        fail(T(f"{iid} nằm trong story {i['story']}: làm tiếp story đó", f"{iid} is in story {i['story']}: continue that story"))
    if not tb.load_triage(team):
        board(team, 'plan', '--lang', lang_of(team))
    of = lambda: next((b for b in tb.load_triage(team)['batches'] if iid in b['issues']), None)
    was = of()
    if was and handed(team, 'start', 'batch', was['id']):
        fail(T(f"{was['id']} đã giao, đang chờ mở session", f"{was['id']} is handed over already and waits for its session"))
    if not was or len(was['issues']) != 1 or _run_state(was) == 'merged':
        board(team, 'move', iid, 'new')
    bid = of()['id']
    return {**_start_batch(team, bid), 'args': {'issue': iid, 'batch': bid}}


def _is_elsewhere(T, x, what):
    where = x['batch'] or x['branch']
    if where:
        fail(T(f'{what} đang được làm trong {where}', f'{what} is worked on in {where}'))


def _set_status(team, issue=None, ticket=None, to=None):
    """The user moves a status by hand: an issue of the backlog is closed or opened, a ticket goes anywhere."""
    T = say(team)
    if ticket:
        _is_elsewhere(T, stories(team).get(ts.story_key_of(ticket)) or fail(f'{ticket}: no such ticket'), ticket)
        return {'note': '. '.join(ts.with_lock(team, lambda: ts.set_ticket(team, ticket, to)))}
    t = tb.load_triage(team)
    b = next((x for x in arr(get(t, 'batches')) if issue in x['issues']), None)
    if to == 'open':
        if _run_state(b) in ACTIVE:
            fail(T(f"{issue} đang nằm trong lượt chạy của {b['id']}", f"{issue} is in the run of {b['id']}"))

        def reopen(i):
            i['status'] = 'open'
            i.pop('closed', None)
        tb.edit_issue(team, issue, reopen)
        if t:
            board(team, 'render')
    elif to not in ts.DROP_AS:
        fail(f"to: open, {', '.join(ts.DROP_AS)}")
    elif t:
        board(team, 'close', issue, to)
    else:
        tb.edit_issue(team, issue, tb.close_as(to))
    return {'note': f'{issue} {to}'}


def _status_risk(team, a):
    T, ticket, to = say(team), a.get('ticket'), a.get('to')
    s = get(stories(team).get(ts.story_key_of(ticket)), 's') if ticket else None
    if not s or to not in ('done', 'dropped'):
        return None
    if to == 'dropped':
        return T(f'Bỏ {ticket} và đóng issue của nó (không sửa).', f"Drops {ticket} and closes its issues (won't fix).")
    left = ', '.join(g for g in (arr(s.get('gates')) or ['code-reviewer']) if get(s, 'verdicts', g, 'v') != 'PASS')
    return T(f'{ticket} được coi là xong dù chưa qua: {left}.', f'Counts {ticket} as done although these did not pass: {left}.') if left else None


def _work_on(team, key, ticket=None):
    T, x = say(team), stories(team).get(key) or fail(f'{key}: no such story')
    s = x['s']
    _is_elsewhere(T, x, key)
    if ts.story_status(s) == 'done':
        fail(T(f'{key} đã xong', f'{key} is done'))
    if ticket:
        k = next((y for y in arr(s.get('tickets')) if y.get('id') == ticket), None) or fail(f'{ticket}: no such ticket')
        if k.get('status') in ts.OVER:
            fail(T(f'{ticket} đã xong', f'{ticket} is over'))
    if handed(team, 'work', 'story', key):
        fail(T(f'{key} đã giao cho Main Session', f'the Main Session has {key} already'))
    if ticket:
        resume = f"the user wants only ticket {ticket} now. Build that one and run the checks; leave the story's other tickets as they are, its gates come when all are built"
    else:
        resume = f"resume this story from its `step` and `next`{' (' + clip(s['next'], 200) + ')' if s.get('next') else ''}"
    return {'state': 'handed', 'note': T('Đã giao cho Main Session', 'The Main Session has it'), 'brief': {'story': key, **({'ticket': ticket} if ticket else {}), 'resume': f'/technical-team:run {key}: {resume}'}}


def _triage(team):
    """Ranking and grouping are the agents' work; done when the board was planned again."""
    T = say(team)
    if handed(team, 'triage'):
        fail(T('Main Session đã nhận yêu cầu triage', 'the Main Session has a triage to do already'))
    return {'state': 'handed', 'note': T('Đã giao cho Main Session', 'The Main Session has it'), 'brief': {'triage': '/technical-team:triage (a click on the hub: every step up to `tb plan`, however few the issues)'}}


def _archive(team, bid=None):
    """Finished batches leave the page; their sessions are the app's, so the Main Session archives those."""
    T, had = say(team), len(arr(get(tb.load_triage(team), 'archive')))
    board(team, 'archive', *([bid] if bid else []))
    out = tb.load_triage(team)['archive'][had:]
    sessions = [{'batch': b['id'], 'session': b['session']} for b in out if str(b.get('session') or '').startswith('local_')]
    names, n = ', '.join(b['id'] for b in out), len(sessions)
    note = T(f"Đã dọn {names} khỏi hub{f', còn {n} session chờ Main Session cất' if n else ''}", f"{names} off the hub{f'; the Main Session archives {n} session(s)' if n else ''}")
    return {'note': note, **({'brief': {'archive': sessions}} if n else {})}


def _settled(T, c, t, everything):
    """How a handed command went on: (state, note), or None while the board does not show it began."""
    at, args = c['at'], c.get('args') or {}
    if c['action'] == 'triage':
        return ('done', T(f"{len(t['batches'])} batch", f"{len(t['batches'])} batches")) if (get(t, 'planned') or '') > at else None
    if c['action'] in ('start', 'fix'):
        bid = args.get('batch')
        b = next((x for x in arr(get(t, 'batches')) if x['id'] == bid), None)
        if (get(b, 'run', 'started') or '') > at:
            br = b['run'].get('branch') or '?'
            return 'done', T(f'{bid} chạy trên nhánh {br}', f'{bid} runs on branch {br}')
        return None if b else ('cancelled', T('Batch không còn nữa', 'The batch is gone'))
    x = everything.get(args.get('story'))
    if not x:
        return 'done', T('Story đã được cất', 'The story is archived')
    moved = _mtime(ts.story_path(x['team'], args['story'])) > at
    return ('done', T('Main Session đã bắt đầu, story có thay đổi', 'The Main Session began: the story moved')) if moved else None


def settle(team):
    """What was handed over is done when the board shows it began; a command whose process died is unknown."""
    T, t, everything = say(team), tb.load_triage(team), stories(team)
    for c in commands(events(team)).values():
        new = None
        if c['state'] == 'running' and not alive(c.get('pid')):
            new = 'unknown', T('Tiến trình chạy lệnh đã tắt trước khi báo kết quả: kiểm tra trạng thái thật trước khi gửi lại', 'The process that ran it ended before it reported: check the real state before you send it again')
        elif c['state'] == 'handed':
            new = _settled(T, c, t, everything)
        if new:
            enter(team, {**{k: v for k, v in c.items() if k not in ('at', 'first')}, 'state': new[0], 'note': new[1]}, c['state'])


# ---- a merge ----
def _merge_batch(team, bid):
    """Merged, checked, then committed: a red check or a conflict leaves the base branch as it was."""
    free = claim(team, 'merge') or fail(say(team)('một lần merge khác đang chạy', 'another merge is running'))
    try:
        return _merge_now(team, bid)
    finally:
        free()


def _check_mergeable(T, team, t, bid, b):
    """The branch to merge and the one the project folder is on; anything that would make the merge unsafe stops it."""
    cwd, br = root(team), get(b, 'run', 'branch')
    if _run_state(b) not in ('review', 'failed'):
        fail(T(f'{bid} chưa có gì để merge', f'{bid} has nothing to merge'))
    if not br:
        fail(f'{bid} has no branch recorded')
    here = git(cwd, 'branch', '--show-current')
    if t.get('base') and here != t['base']:
        fail(T(f"thư mục dự án đang ở nhánh {here}, không phải {t['base']}", f"the project folder is on {here}, not {t['base']}"))
    dirty = len(tb.dirty_files(git(cwd, 'status', '--porcelain', '--untracked-files=no')))
    if dirty:
        fail(T(f'còn {dirty} file chưa commit trong thư mục dự án', f'{dirty} uncommitted file(s) in the project folder'))
    if exists(join(cwd, git(cwd, 'rev-parse', '--git-path', 'MERGE_HEAD'))):
        fail(T('một lần merge khác đang dở dang', 'another merge is unfinished'))
    return br, here


def _merge_branch(T, team, bid, br):
    """Merges `br` and commits it once the project's checks pass → what was checked."""
    cwd = root(team)
    # The board's shared files are often changed here and not committed, and git refuses to merge over them: set them
    # aside when the branch changes them too, and put this side's changes back, by issue ID, after the merge.
    names = lambda *a: (git(team, 'diff', '--name-only', '--relative', *a) or '').split('\n')
    theirs, mine = names(f'HEAD...{br}'), names('HEAD')
    aside = {f: ts.read_text(join(team, f)) for f in ts.SHARED if f in theirs and f in mine and exists(join(team, f))}
    was = json.loads(git(team, 'show', 'HEAD:./backlog.json')) if 'backlog.json' in aside else None
    if aside:
        git(team, 'checkout', 'HEAD', '--', *aside)

    def back():
        for f, text in aside.items():
            ts.write_aside(join(team, f), text)

    def abort():
        if git(cwd, 'merge', '--abort') is None:
            return T('. KHÔNG hoàn tác được: chạy `git merge --abort`', '. NOT undone: run `git merge --abort`')
        back()
        return T('. Đã hoàn tác, nhánh gốc giữ nguyên', '. Undone, the base branch is as before')
    # Two values for one field are the user's to settle, so that is found out while the merge can still be undone.
    settled = lambda: ts.merge_backlog(was, json.loads(aside['backlog.json']), ts.read_board(team)['backlog'])
    try:
        run(['git', 'merge', '--no-ff', '--no-commit', br], cwd)
    except ValueError as e:
        if not git(cwd, 'diff', '--name-only', '--diff-filter=U'):
            back()
            raise
        try:
            files = ', '.join(ts.resolve_backlog(team))
        except Exception as x:
            fail(f'{x}{abort()}')
        if files:
            fail(T(f'xung đột ở {files}', f'conflict in {files}') + abort())
    if was:
        try:
            settled()
        except Exception as e:
            fail(T(f'thay đổi chưa commit ở đây trái với nhánh {br}: {e}', f'changes not committed here clash with {br}: {e}') + abort())
    cmd = config(team).get('checks')
    checked = T('chưa cấu hình lệnh kiểm tra nên chưa kiểm tra gì', 'no check command is set, so nothing was checked')
    if cmd:
        try:
            run([os.environ.get('SHELL') or '/bin/sh', '-c', cmd], cwd, 20)
            checked = T(f'`{cmd}` đạt', f'`{cmd}` passed')
        except Exception as e:
            said = clip(str(e)[-400:])
            fail(T(f'`{cmd}` không đạt: {said}', f'`{cmd}` failed: {said}') + abort())
    try:
        run(['git', 'commit', '--no-edit'], cwd)
    except Exception as e:
        fail(f'{e}{abort()}')

    def put_back():
        ts.write_backlog(team, settled())
        ts.render_team(team)
    if was:
        try:
            ts.with_lock(team, put_back)
        except Exception as e:
            ts.write_aside(_dir(team, 'backlog.before-merge.json'), aside['backlog.json'])
            log(team, {'kind': 'event', 'type': 'error', 'batch': bid, 'note': f"{e}; {T('bản trước merge ở', 'the copy from before the merge is in')} .team/control/backlog.before-merge.json"})
    return checked


def _merge_now(team, bid):
    T, (t, b, _) = say(team), batch_of(team, bid)
    cwd, (br, here) = root(team), _check_mergeable(T, team, t, bid, b)
    if git(cwd, 'merge-base', '--is-ancestor', br, 'HEAD') is None:
        checked = _merge_branch(T, team, bid, br)
    else:
        checked = T('đã nằm sẵn trong nhánh gốc', 'already in the base branch')
    out = board(team, 'merged', bid)
    return {'note': f"{T('Đã merge', 'Merged')} {br} → {here} ({git(cwd, 'rev-parse', '--short', 'HEAD')}); {checked}. {'. '.join(out)}"}


def _merge_risk(team, a):
    T, (t, b, v) = say(team), batch_of(team, a.get('batch'))
    checks, br, base = config(team).get('checks'), get(b, 'run', 'branch'), t.get('base')
    commits, files = (get(v, 'stat', k) if get(v, 'stat', k) is not None else '?' for k in ('commits', 'files'))
    bad = len([r for r in (get(b, 'run', 'results') or {}).values() if not r['ok']])
    return T(f"Merge {br} vào {base} ({commits} commit, {files} file){f', {bad} issue chưa đạt vẫn mở' if bad else ''}. {f'Chạy `{checks}` trước khi commit.' if checks else 'Chưa có lệnh kiểm tra nào chạy trước khi commit.'} Không push.",
             f"Merges {br} into {base} ({commits} commits, {files} files){f'; {bad} issues that did not pass stay open' if bad else ''}. {f'Runs `{checks}` before the commit.' if checks else 'No check runs before the commit.'} No push.")


def _cancel_risk(team, a):
    if _run_state(batch_of(team, a.get('batch'))[1]) == 'queued':
        return None
    bid, discard = a['batch'], a.get('discard')
    return say(team)(f"Bỏ lượt chạy của {bid} khỏi bảng. Nhánh và worktree được giữ; session của nó, nếu còn mở, bạn tự đóng.{' Các issue đã sửa mà chưa merge sẽ mở lại.' if discard else ''}",
                     f"Takes {bid}'s run off the board. Its branch and worktree are kept; close its session yourself if it is still open.{' Issues fixed but not merged open again.' if discard else ''}")


def _needs_risk(team, needs):
    """What must be up first, for the user to confirm."""
    said = '; '.join(needs)
    return say(team)(f'Cần có sẵn trước khi chạy: {said}. Đã sẵn sàng chưa?', f'Must be up before it runs: {said}. Is it ready?') if needs else None


def _seen(team, a):
    log(team, {'kind': 'event', 'type': 'seen', 'key': str(a.get('key'))})
    return {'note': ''}


def _sync(team, a):
    """What the running batches did so far, read from their branches."""
    for b in arr(get(tb.load_triage(team), 'batches')):
        if _run_state(b) == 'running' and b['run'].get('branch'):
            board(team, 'progress', b['id'])
    return {'note': ''}


# ---- the commands ----
# risk: what the user confirms before it runs, None = nothing to confirm. ask: from an agent it always waits for the user. missing: the args it lacks.
ACTIONS = {
    'start': {'ask': True, 'risk': lambda team, a: _needs_risk(team, [f"{i['needs']} ({i['id']})" for i in tb.needs_of(team, batch_of(team, a.get('batch'))[1])]), 'run': lambda team, a: _start_batch(team, a.get('batch'))},
    'fix': {'ask': True, 'missing': lambda a: '' if a.get('issue') else 'issue', 'risk': lambda team, a: _needs_risk(team, [i['needs'] for i in [tb.issues_of(team).get(a['issue'])] if get(i, 'needs')]), 'run': lambda team, a: _fix_issue(team, a['issue'])},
    'status': {'ask': True, 'missing': lambda a: '' if (a.get('issue') or a.get('ticket')) and a.get('to') else 'issue or ticket, to', 'risk': _status_risk, 'run': lambda team, a: _set_status(team, a.get('issue'), a.get('ticket'), a['to'])},
    'triage': {'ask': True, 'run': lambda team, a: _triage(team)},
    'archive': {'ask': True, 'run': lambda team, a: _archive(team, a.get('batch'))},
    'work': {'ask': True, 'missing': lambda a: '' if a.get('story') else 'story', 'run': lambda team, a: _work_on(team, a['story'], a.get('ticket'))},
    'cancel': {'ask': True, 'risk': _cancel_risk, 'run': lambda team, a: {'note': '. '.join(board(team, 'reset', a['batch'], *(['--discard'] if a.get('discard') else [])))}},
    'merge': {'ask': True, 'risk': _merge_risk, 'run': lambda team, a: _merge_batch(team, a['batch'])},
    'seen': {'run': _seen},
    'sync': {'run': _sync},
}
_NO_RISK = lambda team, a: None
_one = threading.RLock()  # the hub answers in threads: only a merge runs beside another command


def _token_of(action, args, risk):
    return digest(dumps([action, args, risk]))


def dispatch(team, c, actor='page'):
    """One command {id, action, args, confirm} from the page, the chat or an agent → its state."""
    T, cid, action, args, confirm = say(team), c.get('id') or str(uuid.uuid4()), c.get('action'), c.get('args', {}), c.get('confirm')
    act = ACTIONS.get(action) if isinstance(action, str) else None
    if not isinstance(cid, str) or not re.match(r'[A-Za-z0-9_-]{6,64}\Z', cid):
        return {'id': cid, 'state': 'rejected', 'note': 'bad id'}
    known = commands(events(team)).get(cid)
    if known:
        return known  # sent twice, run once
    if action in ('approve', 'reject'):
        return _decide(team, action, get(args, 'cmd'), confirm, actor)
    lacks = act.get('missing', lambda a: '')(args) if act and isinstance(args, dict) else ''
    bad = f'{action}: unknown action' if not act else 'args' if not isinstance(args, dict) else f'{action}: {lacks} missing' if lacks else ''
    base = {'kind': 'cmd', 'id': cid, 'action': action, 'args': args, 'actor': actor}

    def answer(e):
        return enter(team, e) or e
    if bad or action in arr(config(team).get('deny')):
        return answer({**base, 'state': 'rejected', 'note': bad or T(f'cấu hình dự án chặn lệnh {action}', f"the project's config denies {action}")})
    try:
        risk = act.get('risk', _NO_RISK)(team, args)
    except Exception as e:
        return answer({**base, 'state': 'failed', 'note': str(e)})
    token = _token_of(action, args, risk) if risk else None
    if actor != 'page' and (act.get('ask') or risk):
        return answer({**base, 'state': 'awaiting', 'risk': risk, 'token': token})
    if risk and confirm != token:
        return {'id': cid, 'action': action, 'state': 'confirm', 'risk': risk, 'token': token}  # nothing ran, nothing is logged
    return _execute(team, {**base, **({'risk': risk} if risk else {})})


def _decide(team, verb, cid, confirm, actor):
    """The user's word on a command that waits: approve or reject."""
    T, c = say(team), commands(events(team)).get(cid)
    if actor != 'page':
        return {'id': cid, 'state': 'rejected', 'note': 'only the user decides'}
    if get(c, 'state') not in (['awaiting', 'handed'] if verb == 'reject' else ['awaiting']):
        return {'id': cid, 'state': 'failed', 'note': T('lệnh này không còn chờ nữa', 'this command does not wait any more')}
    if verb == 'reject':
        return enter(team, {'kind': 'cmd', 'id': cid, 'state': 'cancelled', 'by': actor, 'note': T('Người dùng bỏ lệnh', 'Dropped by the user')}, c['state']) or {**c, 'state': 'cancelled'}
    try:
        risk = ACTIONS[c['action']].get('risk', _NO_RISK)(team, c['args'])
    except Exception as e:
        risk = str(e)
    token = _token_of(c['action'], c['args'], risk) if risk else None
    if risk and confirm != token:
        return {'id': cid, 'action': c['action'], 'state': 'confirm', 'risk': risk, 'token': token}
    return _execute(team, {**c, 'by': actor}, c['state'])


def _execute(team, c, was=None):
    e = {k: v for k, v in c.items() if k not in ('at', 'first', 'token', 'pid')}
    action = c['action']
    if action not in MEANWHILE and merging(team):  # not logged: an approval still waits
        return {'id': c['id'], 'action': action, 'state': 'failed', 'note': say(team)('Đang merge một batch: đợi xong rồi bấm lại', 'A batch is being merged: try again when it is over')}

    def go():
        other = enter(team, {**e, 'state': 'running', 'pid': os.getpid(), 'note': ''}, was)
        if other:
            return other
        try:
            out = {'state': 'done', **ACTIONS[action]['run'](team, c['args'])}
        except Exception as x:
            out = {'state': 'failed', 'note': clip(str(x) or type(x).__name__, 1000)}
        brief = out.pop('brief', None)
        log(team, {**e, **out})
        return {**e, **out, **({'brief': brief} if brief else {})}
    if action == 'merge':
        return go()
    with _one:
        return go()


# ---- what a batch reports ----
_RESULT = re.compile(r'[\s*`-]*(I[0-9]+)[\s*`:]+(fixed|checked|failed)(?![A-Za-z0-9_])[\s*`]*[—–:-]*\s*(.*)\Z', re.I)
_FOUND = re.compile(r'[\s*`-]*NEW\s+(bug|debt|enhancement|check)\s+(\S+)\s*[—–-]+\s*(.+)\Z', re.I)


def read_report(text):
    """A session's last message → the `--note` options of its results, and its new findings."""
    notes, found = [], []
    for line in str(text).splitlines():
        i, n = _RESULT.match(line), _FOUND.match(line)
        if i:
            notes += ['--note', f"{i[1]}={'checked: ' if i[2].lower() == 'checked' else ''}{i[3]}"]
        if n:
            found.append({'sort': n[1].lower(), 'file': re.sub('[`*]', '', n[2]), 'text': n[3]})
    return {'notes': notes, 'found': found}


def report(team, bid, text, branch=None):
    """The last message of a batch's session, brought by the Main Session."""
    if _run_state(batch_of(team, bid)[1]) not in ACTIVE:
        fail(f'{bid} is not running')
    if not re.search(rf'^\W*BATCH {re.escape(bid)} DONE\b', text, re.M | re.A):
        fail(f'no `BATCH {bid} DONE` line: the batch is not over, leave it running')
    r = read_report(text)
    out = board(team, 'collect', bid, *(['--branch', branch] if branch else []), *r['notes'])
    oks = [x['ok'] for x in (batch_of(team, bid)[1]['run'].get('results') or {}).values()]
    had = {e.get('key') for e in events(team)}
    log(team, {'kind': 'event', 'type': 'result', 'batch': bid, 'ok': oks.count(True), 'bad': oks.count(False), 'note': '. '.join(x for x in out if x.startswith('warning'))})
    for f in r['found']:
        key = digest(dumps([bid, f]))
        if key not in had:
            log(team, {'kind': 'event', 'type': 'found', 'batch': bid, 'key': key, **f})
        out.append(f"new finding {key}: {f['sort']} {f['file']} — {f['text']}")
    return out


# ---- what the page shows ----
def _story_row(x):
    s, issues = x['s'], arr(x['s'].get('issues'))
    return {
        'key': s['key'], 'at': _mtime(ts.story_path(x['team'], s['key'])), 'status': ts.story_status(s), **pick(s, ('title', 'step', 'next')), 'round': s.get('round') or 0, 'batch': x['batch'], 'branch': x['branch'],
        'gates': arr(s.get('gates')), 'verdicts': s.get('verdicts') or {}, 'questions': arr(s.get('questions')), 'scope': get(s, 'contract', 'scope'), 'accept': arr(get(s, 'contract', 'accept')),
        'findings': [pick(f, ('id', 'title', 'by', 'severity', 'blocking', 'status', 'owner', 'detail', 'test')) for f in arr(s.get('findings'))],
        'tickets': [{**pick(t, ('id', 'title', 'owner', 'status', 'priority', 'desc', 'files', 'depends', 'acs', 'sprint')), 'issues': [i['id'] for i in issues if i.get('ticket') == t.get('id')]} for t in arr(s.get('tickets'))],
        'issues': [i['id'] for i in issues]}


def snapshot(team):
    settle(team)
    t, evs, c = tb.load_triage(team), events(team), config(team)
    if t:
        v = tb.view(team, t)
    else:
        v = {'batches': [], 'issues': [{**i, 'files': arr(i.get('files')), 'depends': arr(i.get('depends')), 'batch': None, 'state': 'done' if tb.is_closed(i) else 'out'} for i in tb.issues_of(team).values()]}
    cmds = sorted(commands(evs).values(), key=lambda x: x['first'], reverse=True)
    known = {e.get('key') for e in evs if e.get('type') == 'seen'}
    return {
        'v': 1, 'project': get(t, 'project') or basename(root(team)), 'lang': lang_of(team), 'base': get(t, 'base') or None, 'branch': git(root(team), 'branch', '--show-current'), 'planned': bool(t),
        'checks': c['checks'], 'batches': [{k: x for k, x in b.items() if k != 'session'} for b in v['batches']], 'issues': v['issues'], 'stories': [_story_row(x) for x in stories(team).values()],
        'commands': [*[x for x in cmds if x['state'] in OPEN_CMD], *[x for x in cmds if x['state'] not in OPEN_CMD][:60]],
        'events': [e for e in evs if e.get('kind') == 'event' and e.get('type') != 'seen'][-120:][::-1],
        'found': [e for e in evs if e.get('type') == 'found' and e.get('key') not in known], 'docs': docs(team),
    }


def freed(team):
    """The user asked for these batches while they were blocked, and nothing blocks them any more."""
    with _one:
        t, out = tb.load_triage(team), []
        if not t or merging(team):
            return out
        for b in tb.view(team, t)['batches']:
            if not b['queued'] or b['state'] != 'ready' or handed(team, 'start', 'batch', b['id']):
                continue
            go = {'action': 'start', 'args': {'batch': b['id']}}
            r = dispatch(team, go)
            if r['state'] != 'confirm':
                out.append(r)
                continue
            # What it needs was confirmed when it was queued. If not (queued in the chat, or the need is new) it stays ready, for the user to run.
            asked = [c for c in commands(events(team)).values() if c['action'] in ('start', 'fix') and get(c, 'args', 'batch') == b['id']]
            said = (asked[-1].get('risk') or '') if asked and asked[-1]['state'] == 'done' else None
            if said is not None and all(i['needs'] in said for i in tb.needs_of(team, b)):
                out.append(dispatch(team, {**go, 'confirm': r['token']}))
        return out


# ---- command line ----
def status(team):
    s = snapshot(team)
    return json.dumps({
        'batches': [{**pick(b, ('id', 'name', 'state', 'branch')), 'waits': [w['id'] for w in b['waits']]} for b in s['batches']],
        'commands': [pick(c, ('id', 'action', 'args', 'state', 'note')) for c in s['commands'] if c['state'] in OPEN_CMD],
        'stories': [pick(x, ('key', 'status', 'next', 'batch', 'branch')) for x in s['stories'] if x['status'] != 'done'],
        'found': len(s['found'])}, ensure_ascii=False, indent=1)


def _do(team, text, asked):
    r = dispatch(team, json.loads(text), 'page' if asked else 'main')
    print(dumps({**pick(r, ('id', 'action', 'state')), 'note': r.get('note') or r.get('risk') or '', **({'confirm': r['token']} if r['state'] == 'confirm' else {}), **({'brief': r['brief']} if r.get('brief') else {})}))
    return 1 if r['state'] in ('failed', 'rejected') else 0


def _run(argv):
    opt, pos, todo = {}, [], list(argv)
    while todo:
        a = todo.pop(0)
        if a == '--asked':
            opt['asked'] = True
        elif a.startswith('--'):
            opt[a[2:]] = todo.pop(0) if todo else None
        else:
            pos.append(a)
    team = opt.get('team') or main_team(os.getcwd()) or fail('no .team/ here')
    if not exists(team):
        fail(f'{team}: not found')
    cmd, arg = pos[0] if pos else '', lambda n: pos[n] if len(pos) > n else None
    if opt.get('lang') in ('vi', 'en'):
        set_config(team, lang=opt['lang'])
    if cmd in ('open', 'serve', 'wait'):
        import hub
        if cmd == 'open':
            print(hub.open_page(abspath(team)))
        elif cmd == 'serve':
            hub.serve(abspath(team))
        else:
            print(hub.wait(abspath(team), **({'minutes': float(opt['minutes'])} if opt.get('minutes') else {})))
    elif cmd == 'report':
        print('\n'.join(report(team, arg(1), ts.read_text(arg(2) or fail('report <B> <file>')), opt.get('branch'))))
    elif cmd == 'checks':
        set_config(team, checks=arg(1) if arg(1) is not None else fail("checks '<command>'"))
        print(f"checks: {arg(1) or 'none'}")
    elif cmd == 'do':
        return _do(team, arg(1) or fail("do '<json>'"), opt.get('asked'))
    elif cmd == 'status':
        print(status(team))
    elif cmd == 'log':
        n = arg(1)
        print('\n'.join(map(dumps, events(team)[-(int(n) if n and n.isdigit() and int(n) else 30):])))
    else:
        fail('commands: open wait report do checks status log')
    return 0


def main(argv):
    ts.utf8_stdio()
    try:
        return _run(argv)
    except Exception as x:
        print(str(x) or type(x).__name__, file=sys.stderr)
        return 1


if __name__ == '__main__':
    sys.modules['control'] = sys.modules['__main__']  # hub.py imports this module: one copy, one lock
    sys.exit(main(sys.argv[1:]))
