#!/usr/bin/env python3
"""The technical team's board. JSON is the source of truth, one file per story.

  .team/stories/<KEY>.json  a story (epic): its run state (step, next, round, gates, verdicts, findings, questions,
                            decisions), its tickets[] and the issues[] that belong to it
  .team/backlog.json        nextIssue, the sprint, issues with no story (escaped bugs, risks)
  .team/archive/<S>.jsonl   one line per ticket / issue closed, finding left unfixed, in sprint <S> (written at sprint close)
  .team/work/<KEY>.md       the story's document; moved to archive/ when the story is done (every render)
  .team/TASKS.md, ISSUES.md views generated from the JSON; nobody edits them

Statuses are the hooks' (hooks/guard.py): a spawn, a Handoff or a gate's verdict moves them. A write by an
agent that changes a status is refused (check_write). Used by the hook, the orchestrator's shell and the tests:

  python3 tools/team_state.py render [<.team>]            → rewrite TASKS.md and ISSUES.md
  python3 tools/team_state.py check [<.team>]             → schema + plan rules of every story and the backlog (exit 1)
  python3 tools/team_state.py report [<.team>] [--json]   → standup: done / doing / blocked / stalled, sprint progress, signals
  python3 tools/team_state.py drift [<.team>] [--json]    → board vs its views and git (exit 1 on drift)
  python3 tools/team_state.py from-issue <I<n>…> [<.team>]  → a one-ticket story for issues with no story (several: they share a file)
  python3 tools/team_state.py close-sprint [<.team>] [--delete] → archive (or delete) closed work, next sprint current
  python3 tools/team_state.py accept <KEY> <gate> [<.team>] → the user accepts a gate's `PASS (not run: …)` as PASS
  python3 tools/team_state.py accept <KEY> qa --trivial "<reason>" [<.team>] → a trivial change code-reviewer passed: qa PASS without a run
  python3 tools/team_state.py drop <KEY> <not-a-bug|wontfix|duplicate|verified> [<.team>] → the user ends a story with nothing to fix
  python3 tools/team_state.py merge-backlog [<.team>]     → during a git merge: backlog.json merged by issue ID, the views rendered, all staged
  python3 tools/team_state.py migrate [<.team>] [--write] → items/ + TASKS.md + ISSUES.md (≤0.43) to stories/ + backlog
  python3 tools/team_state.py triggers [--diff] [<file...>] [--team <.team>] → which gates and agents the files call for
  python3 tools/team_state.py docs [<.team>]              → the hand-written documents: sections, sizes, dead paths (exit 1)
  python3 tools/team_state.py settle <KEY> [<.team>]      → file the spec of a partly dropped story

Standard library only, Python ≥ 3.9. Times are milliseconds since the epoch.
"""
import json
import math
import os
import re
import subprocess
import sys
import threading
import time
from datetime import datetime, timezone
from os.path import abspath, basename, dirname, exists, join

ROUND_CAP = 3
KEY_RE = re.compile(r'[A-Z][A-Z0-9]{1,5}\Z')
AREA_RE = re.compile(r'[A-Z][A-Z0-9-]{0,23}\Z')
FINDING_ID_RE = re.compile(r'F[1-9][0-9]*\Z')
ISSUE_ID_RE = re.compile(r'I[1-9][0-9]*\Z')
TICKET_STATUSES = ['todo', 'doing', 'blocked', 'done', 'dropped']
# A story ends without a fix (no bug, won't fix, a duplicate, checked and fine) only on the user's word: `team_state.py drop`.
DROP_AS = ['not-a-bug', 'wontfix', 'duplicate', 'verified']
# in-progress and fixed are the hooks' (a ticket starts or is done); the rest are qa's triage calls.
ISSUE_STATUSES = ['new', 'open', 'needs-info', 'in-progress', 'fixed', 'duplicate', 'not-a-bug', 'wontfix', 'verified']
ISSUE_AGENT_STATUSES = ['new', 'open', 'needs-info', 'duplicate', 'not-a-bug', 'wontfix']
ISSUE_CLOSED = ['fixed', 'duplicate', 'not-a-bug', 'wontfix', 'verified']
# check = nothing to build: a live check or an audit. It has no story and no gate; the batch that looked at all of its `accept` closes it as `verified`.
ISSUE_TYPES = ['bug', 'enhancement', 'debt', 'risk', 'check']
SEVERITIES = ['blocker', 'critical', 'major', 'minor', 'trivial']
PRIORITIES = ['P1', 'P2', 'P3']
BUILDERS = ['developer', 'dba', 'devops']
GATES = ['code-reviewer', 'security', 'dba', 'qa']
FINDING_SEVERITIES = ['blocker', 'critical', 'major', 'minor']
# open → fixed, or fixed → reopened → fixed …; open → challenged (the fixer's evidence, once) → rejected or back to open.
FINDING_STATUSES = ['open', 'fixed', 'reopened', 'challenged', 'deferred', 'rejected']
FINDING_CLOSED = ['fixed', 'deferred', 'rejected']
LIMITS = {'titleWords': 8, 'title': 60, 'desc': 25, 'next': 30, 'detail': 40, 'notes': 5, 'line': 300, 'story': 20000, 'scope': 40}
STALL_HOURS = 24
SCAN_DAYS = 90
HOUR = 3600 * 1000
DAY = 24 * HOUR
OVER = ('done', 'dropped')


# ---- small helpers ----
def now_ms():
    return int(time.time() * 1000)


def is_str(v):
    return isinstance(v, str)


def is_int(v):
    return (isinstance(v, int) and not isinstance(v, bool)) or (isinstance(v, float) and v.is_integer())


def arr(v):
    return v if isinstance(v, list) else []


def get(o, *path):
    """o[a][b]… of JSON that may have any shape; None when a step is missing."""
    for k in path:
        o = o.get(k) if isinstance(o, dict) else None
    return o


def pick(o, keys):
    """These keys of o, the ones it has."""
    return {k: o[k] for k in keys if k in o}


def words(s):
    return len(str(s or '').split())


def dumps(o):
    return json.dumps(o, ensure_ascii=False, separators=(',', ':'))


def _no_constant(x):
    raise ValueError(f'{x} is not JSON')


def parse_json(text):
    return json.loads(text, parse_constant=_no_constant)


def uniq(xs):
    return list(dict.fromkeys(xs))


def read_text(f):
    with open(f, encoding='utf-8', errors='replace', newline='') as h:
        return h.read()


def write_text(f, text):
    with open(f, 'w', encoding='utf-8', errors='replace', newline='') as h:
        h.write(text)


def append_text(f, text):
    with open(f, 'a', encoding='utf-8', errors='replace', newline='') as h:
        h.write(text)


def lf(text):
    return str(text).replace('\r\n', '\n')


def run_git(args, cwd, timeout=5):
    """git's output; raises when git is missing, fails or is too slow."""
    r = subprocess.run(['git', *args], cwd=cwd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=timeout)
    if r.returncode:
        raise RuntimeError(f"git {' '.join(args)}: {r.stderr.decode('utf-8', 'replace').strip()}")
    return r.stdout.decode('utf-8', 'replace')


def git_lines(args, cwd, timeout=5):
    return [x for x in run_git(args, cwd, timeout).split('\n') if x]


def today(now=None):
    """The user's date, not UTC's: a ticket closed at 01:00 in Hanoi closes today."""
    return datetime.fromtimestamp((now_ms() if now is None else now) / 1000).strftime('%Y-%m-%d')


def iso(ms=None):
    """2026-12-23T18:30:00.000Z, now or at `ms`: sorts as text."""
    t = datetime.fromtimestamp((time.time() * 1000 if ms is None else ms) / 1000, timezone.utc)
    return f"{t:%Y-%m-%dT%H:%M:%S}.{t.microsecond // 1000:03d}Z"


def ms_of(at):
    """An ISO timestamp → ms since the epoch."""
    return datetime.fromisoformat(f'{at}T00:00:00+00:00' if len(at) == 10 else re.sub(r'Z\Z', '+00:00', at)).timestamp() * 1000


def cell(s, n=80):
    text = '–' if s is None else s if is_str(s) else dumps(s)
    return ' '.join(text.replace('|', '/').split())[:n] or '–'


def role(agent_type):
    return re.sub(r'^technical-team:team-', '', str(agent_type or ''))


def derive_key(slug, taken=()):
    """A short key for IDs, readable as the slug, never one taken; None when none is free (never a digit suffix):
    first word (4, then 6 letters), then fewer letters of it plus the rest (cart-charges → CARTCH, cart-chosen → CARCHO)."""
    parts = [w for w in (re.sub(r'[^a-zA-Z0-9]', '', w) for w in str(slug).split('-')) if w]
    first, tail = (parts[0] if parts else ''), ''.join(parts[1:])
    tries = [first[:4], first[:6]]
    if tail:
        tries += [first[:i] + tail[:6 - i] for i in range(min(4, len(first)), 0, -1)]
    for k in tries:
        k = re.sub(r'^([0-9]+)(.*)$', r'\2\1', k.upper())[:6]
        if KEY_RE.match(k) and k not in taken:
            return k
    return None


def label(story):
    area = get(story, 'area')
    return f"[{area if is_str(area) and AREA_RE.match(area) else get(story, 'key')}] {get(story, 'key')}"


def open_blocking(story):
    return [f for f in arr(get(story, 'findings')) if get(f, 'blocking') and get(f, 'status') not in FINDING_CLOSED]


def round_of(story):
    return get(story, 'round') or 0


def is_capped(story):
    return round_of(story) >= ROUND_CAP and len(open_blocking(story)) > 0


def story_key_of(ticket_id):
    m = re.match(r'([A-Z][A-Z0-9]{1,5})-T[0-9]+\Z', str(ticket_id))
    return m[1] if m else None


def story_status(s):
    """A story's status is derived from its tickets: any blocked → blocked, all done or dropped → done, any doing → doing, else todo."""
    t = [get(x, 'status') for x in arr(get(s, 'tickets'))]
    if not t:
        return 'todo'
    if 'blocked' in t:
        return 'blocked'
    if all(x in OVER for x in t):
        return 'done'
    return 'doing' if 'doing' in t or 'done' in t else 'todo'


# ---- schema ----
class Req:
    """Collects the message of every rule that does not hold."""

    def __init__(self, at=''):
        self.errs, self.at = [], at

    def __call__(self, ok, message):
        if not ok:
            self.errs.append(f'{self.at}{message}')


def _title_ok(req, v, at=''):
    req(is_str(v) and len(v) <= LIMITS['title'] and words(v) <= LIMITS['titleWords'], f"{at}title: ≤{LIMITS['titleWords']} words, ≤{LIMITS['title']} chars")


def _short(v, n):
    return v is None or (is_str(v) and words(v) <= n)


def _desc_ok(req, v, at=''):
    req(_short(v, LIMITS['desc']), f"{at}desc: ≤{LIMITS['desc']} words")


def _one_of(v, options):
    return is_str(v) and v in options


def _list_of(v, ok):
    return isinstance(v, list) and all(ok(x) for x in v)


def _at(kind, n, x):
    i = get(x, 'id')
    return f"{kind}[{n}]{f' {i}' if i else ''}: "


def validate_issue(i, at=''):
    req = Req(at)
    if not isinstance(i, (dict, list)):
        return [f'{at}must be an object']
    iid = get(i, 'id')
    req(is_str(iid) and ISSUE_ID_RE.match(iid), 'id: I<n>')
    _title_ok(req, get(i, 'title'))
    _desc_ok(req, get(i, 'desc'))
    req(_one_of(get(i, 'type'), ISSUE_TYPES), f"type: one of {', '.join(ISSUE_TYPES)}")
    req(get(i, 'severity') is None or _one_of(get(i, 'severity'), SEVERITIES), f"severity: one of {', '.join(SEVERITIES)}")
    req(get(i, 'priority') is None or _one_of(get(i, 'priority'), PRIORITIES), f"priority: one of {', '.join(PRIORITIES)}")
    area = get(i, 'area')
    req(area is None or (is_str(area) and AREA_RE.match(area)), 'area: capitals (CART, USER-AUTH)')
    req(_one_of(get(i, 'status'), ISSUE_STATUSES), f"status: one of {', '.join(ISSUE_STATUSES)}")
    req(_short(get(i, 'source'), 8), 'source: ≤8 words')
    req(get(i, 'ticket') is None or story_key_of(get(i, 'ticket')), 'ticket: <KEY>-T<n>')
    req(get(i, 'files') is None or _list_of(get(i, 'files'), lambda x: is_str(x) and x.strip()), 'files: a list of paths')
    req(get(i, 'depends') is None or _list_of(get(i, 'depends'), lambda x: is_str(x) and ISSUE_ID_RE.match(x) and x != iid), 'depends: a list of other issue IDs')
    for k in ('accept', 'needs', 'seen', 'hurts'):
        req(_short(get(i, k), LIMITS['desc']), f"{k}: ≤{LIMITS['desc']} words")
    esc = get(i, 'escaped')
    req(esc is None or (is_str(esc) and KEY_RE.match(esc)), 'escaped: the closed story key it escaped from')
    return req.errs


def _validate_contract(req, c):
    req(isinstance(c, dict), 'contract: {scope, accept, out}')
    scope, accept, out = get(c, 'scope'), get(c, 'accept'), get(c, 'out')
    req(is_str(scope) and words(scope) <= LIMITS['scope'], f"contract.scope: ≤{LIMITS['scope']} words")
    req(_list_of(accept, lambda a: is_str(a) and words(a) <= 25) and len(accept) > 0, 'contract.accept: the acceptance tests (path::name or a check, ≤25 words each), at least one')
    req(out is None or _list_of(out, lambda a: is_str(a) and words(a) <= 15), 'contract.out: what is out of scope (≤15 words each)')


def validate_story(s, file=''):
    if not isinstance(s, dict):
        return ['story must be a JSON object']
    req = Req()
    key = s.get('key')
    req(is_int(s.get('v')) and s['v'] == 2, 'v must be 2')
    req(is_str(key) and KEY_RE.match(key), 'key: 2-6 capitals or digits, first a capital (CART, I7)')
    if file and is_str(key):
        req(stem(file, '.json') == key, f'file name must be {key}.json')
    _title_ok(req, s.get('title'))
    _desc_ok(req, s.get('desc'))
    area = s.get('area')
    req(area is None or (is_str(area) and AREA_RE.match(area)), 'area: capitals (CART, USER-AUTH)')
    req(_one_of(s.get('status'), ['todo', 'doing', 'blocked', 'done']), 'status: todo, doing, blocked or done (derived from the tickets)')
    req(s.get('step') is None or (is_str(s['step']) and len(s['step']) <= 40), 'step: short name of the current step')
    req(_short(s.get('next'), LIMITS['next']), f"next: ≤{LIMITS['next']} words")
    rnd = 0 if s.get('round') is None else s['round']
    req(is_int(rnd) and rnd >= 0, 'round: a whole number from 0')
    req(s.get('gates') is None or _list_of(s['gates'], lambda g: _one_of(g, GATES)), f"gates: a list of {', '.join(GATES)}")
    req(s.get('skip') is None or _list_of(s['skip'], lambda g: _one_of(g, GATES) and g != 'code-reviewer'), 'skip: gates the user turned off (-qa); never code-reviewer')
    req(s.get('suggest') is None or _list_of(s['suggest'], lambda a: _one_of(a, TRIGGER_AGENTS)), f"suggest: a list of {', '.join(TRIGGER_AGENTS)}")
    if s.get('contract') is not None:
        _validate_contract(req, s['contract'])
    req(s.get('verdicts') is None or isinstance(s['verdicts'], dict), 'verdicts: {gate: {v, round}}')
    req(s.get('folders') is None or _list_of(s['folders'], is_str), 'folders: a list of paths')
    for k in ('questions', 'decisions', 'notes', 'findings', 'tickets', 'issues'):
        req(s.get(k) is None or isinstance(s[k], list), f'{k}: an array')
    req(all(get(d, 'skip') is None or (get(d, 'skip') == 'design-options' and get(d, 'by') == 'user' and is_str(get(d, 'text')) and get(d, 'text').strip()) for d in arr(s.get('decisions'))),
        'decisions: skip is "design-options", by "user", with their words in text')
    req(len(arr(s.get('notes'))) <= LIMITS['notes'], f"notes: ≤{LIMITS['notes']}")
    _validate_findings(req, s)
    _validate_tickets(req, s)
    for n, i in enumerate(arr(s.get('issues'))):
        req.errs += validate_issue(i, _at('issues', n, i))
    req(len(dumps(s)) <= LIMITS['story'], f"story over {LIMITS['story']} chars: split it, close findings, drop detail")
    return req.errs


def _validate_findings(req, s):
    seen = []
    for n, f in enumerate(arr(s.get('findings'))):
        at = _at('findings', n, f)
        if not isinstance(f, dict):
            req.errs.append(f'{at}must be an object')
            continue
        fid = f.get('id')
        req(is_str(fid) and FINDING_ID_RE.match(fid) and fid not in seen, f'{at}id F<n>, unique in the story')
        seen.append(fid)
        _title_ok(req, f.get('title'), at)
        req(_one_of(f.get('by'), GATES), f"{at}by one of {', '.join(GATES)}")
        req(_one_of(f.get('severity'), FINDING_SEVERITIES), f"{at}severity one of {', '.join(FINDING_SEVERITIES)}")
        req(isinstance(f.get('blocking'), bool), f'{at}blocking true or false')
        req(_one_of(f.get('status'), FINDING_STATUSES), f"{at}status one of {', '.join(FINDING_STATUSES)}")
        req(not f.get('blocking') or (is_str(f.get('test')) and len(f['test'].strip()) >= 3), f'{at}a blocking finding needs test (failing test path::name or a repro command)')
        req(f.get('owner') is None or story_key_of(f['owner']) == s.get('key'), f'{at}owner: a ticket of this story')
        req(_short(f.get('detail'), LIMITS['detail']), f"{at}detail ≤{LIMITS['detail']} words")
        req(f.get('status') != 'challenged' or (is_str(f.get('challenge')) and f['challenge'].strip()), f"{at}a challenged finding needs challenge (the fixer's evidence)")


def _validate_tickets(req, s):
    seen = []
    for n, t in enumerate(arr(s.get('tickets'))):
        at = _at('tickets', n, t)
        if not isinstance(t, dict):
            req.errs.append(f'{at}must be an object')
            continue
        tid = t.get('id')
        req(is_str(tid) and story_key_of(tid) is not None and story_key_of(tid) == s.get('key') and tid not in seen, f"{at}id {s.get('key')}-T<n>, unique")
        seen.append(tid)
        _title_ok(req, t.get('title'), at)
        _desc_ok(req, t.get('desc'), at)
        req(_one_of(t.get('owner'), BUILDERS), f"{at}owner one of {', '.join(BUILDERS)}")
        req(_one_of(t.get('status'), TICKET_STATUSES), f"{at}status one of {', '.join(TICKET_STATUSES)}")
        req(t.get('priority') is None or _one_of(t['priority'], PRIORITIES), f"{at}priority one of {', '.join(PRIORITIES)}")
        for k in ('files', 'depends', 'acs', 'outside'):
            req(t.get(k) is None or _list_of(t[k], is_str), f'{at}{k}: a list of strings')


_SPRINT_ID = re.compile(r'S[1-9][0-9]*\Z')
_DATE = re.compile(r'[0-9]{4}-[0-9]{2}-[0-9]{2}\Z')


def validate_backlog(b):
    if not isinstance(b, dict):
        return ['backlog must be a JSON object']
    req = Req()
    req(is_int(b.get('v')) and b['v'] == 2, 'v must be 2')
    req(is_int(b.get('nextIssue')) and b['nextIssue'] >= 1, 'nextIssue: the next I<n> number')
    date = lambda d: d is None or (is_str(d) and _DATE.match(d))
    req(b.get('sprint') is None or isinstance(b['sprint'], dict), 'sprint: {current, next}')
    for k in ('current', 'next'):
        x = get(b, 'sprint', k)
        req(x is None or (isinstance(x, dict) and is_str(x.get('id')) and _SPRINT_ID.match(x['id']) and date(x.get('start')) and date(x.get('end'))), f'sprint.{k}: {{id: S<n>, goal, start, end (YYYY-MM-DD)}}')
    req(isinstance(b.get('issues'), list), 'issues: an array')
    for n, i in enumerate(arr(b.get('issues'))):
        req.errs += validate_issue(i, _at('issues', n, i))
    return req.errs


def spec_text(team, key):
    """The story's spec, work/<KEY>.md; '' when there is none."""
    f = join(team, 'work', f'{key}.md')
    return read_text(f) if exists(f) else ''


def plan_problems(s, spec=''):
    """Plan rules on a story's tickets (warnings): files, dependencies that exist, no cycle, no file overlap in a parallel group, every AC of
    the spec (`spec`, '' = none) in a ticket that is not dropped."""
    out = []
    add = lambda tid, rule, detail: out.append({'ticket': tid, 'rule': rule, 'detail': detail})
    by_id = {t['id']: t for t in arr(s.get('tickets'))}
    for t in by_id.values():
        if t.get('status') not in OVER and not arr(t.get('files')):
            add(t['id'], 'files', 'no files')
        for d in arr(t.get('depends')):
            if d == t['id']:
                add(t['id'], 'self-dependency', 'depends on itself')
            elif d not in by_id and story_key_of(d) == s.get('key'):
                add(t['id'], 'unknown-dependency', f'"{d}" is not a ticket of {s["key"]}')
    state = {}

    def visit(tid, path):
        if state.get(tid) == 'done':
            return
        if state.get(tid) == 'open':
            add(tid, 'cycle', f"dependency cycle: {' -> '.join([*path, tid])}")
            return
        state[tid] = 'open'
        for d in arr(by_id[tid].get('depends')):
            if d != tid and d in by_id:
                visit(d, [*path, tid])
        state[tid] = 'done'

    for tid in by_id:
        visit(tid, [])
    groups = {}
    for t in by_id.values():
        if t.get('group') and t.get('status') not in OVER:
            groups.setdefault(dumps(t['group']), []).append(t)
    for g in groups.values():
        for i, x in enumerate(g):
            for y in g[i + 1:]:
                pair = f"{x['id']}, {y['id']}"
                if y['id'] in arr(x.get('depends')) or x['id'] in arr(y.get('depends')):
                    add(pair, 'dependency-order', 'a ticket and its dependency are in one parallel group')
                for p in (f.lower() for f in arr(x.get('files'))):
                    for q in (f.lower() for f in arr(y.get('files'))):
                        if p == q or p.startswith(f"{re.sub('/$', '', q)}/") or q.startswith(f"{re.sub('/$', '', p)}/"):
                            add(pair, 'file-overlap', f'{p} and {q} overlap in one parallel group')
    live = [t for t in by_id.values() if t.get('status') != 'dropped']
    if live and story_status(s) != 'done':
        held = {a for t in live for a in arr(t.get('acs'))}
        missed = [a for a in uniq(x['id'] for x in _ac_lines(spec)) if a not in held]
        if missed:
            add(s['key'], 'uncovered-ac', f"{', '.join(missed)} in no ticket")
    return out


# A blocking finding points at code and says what goes wrong. Checked when it is written, so a board written before stays valid.
_FILE_LINE_RE = re.compile(r'\S:[0-9]+')
_SCENARIO_WORDS = 4


# ---- the write rule: statuses are the hooks' ----
def bar_problems(i):
    """The bar for an issue nobody asked for (run-kit workspace.md § The bar): what code can check of it. A risk is the plan's, not work."""
    if re.match(r'user\b', str(get(i, 'source') or ''), re.I | re.A) or get(i, 'type') == 'risk':
        return []
    e = []
    no = lambda m: e.append(f"{get(i, 'id')} is below the bar: {m}")
    if get(i, 'type') in ('debt', 'enhancement'):
        no(f"{i['type']} is recorded only when the user asked for it (source: user…)")
    if get(i, 'severity') == 'trivial':
        no('trivial, so not worth an issue')
    if not get(i, 'hurts'):
        no('no `hurts` (who, using the app as intended today, gets what wrong)')
    if get(i, 'type') != 'check' and not get(i, 'seen'):
        no('no `seen` (the failing test, command or steps that showed it; read in the code is not seen)')
    return e


def _by_id(items):
    out = {}
    for x in arr(items):
        i = get(x, 'id')
        out[i if is_str(i) else dumps(i)] = x
    return out


def check_write(before, after, known=None):
    """`before` / `after`: the file's JSON before and after an agent's write (before None = a new file). Returns refusals.
    known: every issue ID on the board, so an issue that only moves between files is not a new one. Left out = no bar."""
    e = []
    b, a = before if isinstance(before, dict) else {}, after if isinstance(after, dict) else {}
    if after and before and a.get('status') != b.get('status'):
        e.append(f"story status {b.get('status')} → {a.get('status')}: derived from the tickets by the hook")
    if after and not before and a.get('key') and a.get('status') != 'todo':
        e.append('a new story starts with status todo')
    for k in ('verdicts', 'closed'):
        if after and dumps(a.get(k)) != dumps(b.get(k)):
            e.append(f'story {k}: written by the hook')
    if after and round_of(a) != round_of(b):
        e.append(f'story round {round_of(b)} → {round_of(a)}: the hook counts fix batches')
    bf = _by_id(b.get('findings'))
    for f in arr(a.get('findings')):
        if not get(f, 'blocking') or get(bf.get(str(f.get('id'))), 'blocking'):
            continue
        if not _FILE_LINE_RE.search(str(f.get('file') or '')):
            e.append(f"{f.get('id')}: a blocking finding needs file (path:line)")
        if words(f.get('detail')) < _SCENARIO_WORDS:
            e.append(f"{f.get('id')}: a blocking finding needs detail (the input or state, and the wrong result)")
    for g in arr(b.get('gates')):
        if after and g not in arr(a.get('gates')) and g not in arr(a.get('skip')):
            e.append(f'gate {g} removed: only the user turns a gate off (-{g} → skip)')
    bt, at = _by_id(b.get('tickets')), _by_id(a.get('tickets'))
    for t in arr(a.get('tickets')):
        tid, o = get(t, 'id'), bt.get(str(get(t, 'id')))
        if o is None and get(t, 'status') != 'todo':
            e.append(f'{tid}: a new ticket starts todo')
        if o is not None and get(o, 'status') != get(t, 'status'):
            e.append(f"{tid} status {get(o, 'status')} → {get(t, 'status')}: the hook moves tickets (spawn, Handoff, gate verdict)")
        for k in ('closed', 'built'):
            if o is not None and get(o, k) != get(t, k):
                e.append(f'{tid} {k}: written by the hook')
    for tid, t in bt.items():
        if tid not in at and get(t, 'status') != 'todo':
            e.append(f"{tid} is {get(t, 'status')}: only a todo ticket can be removed")
    bi, ai = _by_id(b.get('issues')), _by_id(a.get('issues'))
    for i in arr(a.get('issues')):
        iid, st, o = get(i, 'id'), get(i, 'status'), bi.get(str(get(i, 'id')))
        if o is None and known is not None and iid not in known:
            e += bar_problems(i)
        if o is None and st not in ('new', 'open', 'needs-info'):
            e.append(f'{iid}: a new or moved issue starts new, open or needs-info')
        if o is not None and get(o, 'status') != st and not (st in ISSUE_AGENT_STATUSES and get(o, 'status') != 'in-progress'):
            e.append(f"{iid} status {get(o, 'status')} → {st}: in-progress and fixed are the hook's")
        if o is not None and get(o, 'closed') != get(i, 'closed'):
            e.append(f'{iid} closed: written by the hook')
    for iid, i in bi.items():
        if iid not in ai and get(i, 'status') == 'in-progress':
            e.append(f'{iid} is in-progress: it stays with its story until fixed')
    return e


# ---- triggers: which gates and agents a set of files calls for (before the brief: planned files; after the build: the diff) ----
# Gates join the story's `gates`; the rest are suggestions for the orchestrator. Tests and the team's own files call nothing.
TRIGGER_AGENTS = ['security', 'dba', 'qa', 'devops', 'writer', 'designer']
_IA = re.I | re.A
# A screen named by its file, outside a screens/ folder: `SessionPage.tsx`, `cart_screen.dart` (case matters: not Preview.tsx).
_SCREEN_FILE = re.compile(r'([a-z0-9](Screen|Page|View)|(^|[/_-])(screen|page|view))\.(tsx|jsx|vue|svelte|dart|swift|kt)\Z')
TRIGGERS = {
    'security': [re.compile(r'(^|[/_.-])(auth(?!or)|oauth|login|logout|signin|signup|session|token|jwt|password|passwd|secret|credential|crypto|encrypt|permission|role|acl|rbac|payment|billing|checkout|stripe|paypal|refund|payout|webhook|upload|sanitiz|cors|csrf)|(^|/)\.env', _IA)],
    'dba': [re.compile(r'(^|/)(migrations?|schema|prisma|db|database|models?|entities|repositor(y|ies)|seeds?)(/|\.|\Z)|\.sql\Z', _IA)],
    'qa': [re.compile(r'(^|/)(screens?|pages?|views?|routes?|navigation|navigators?|controllers?|handlers?|api|graphql|integrations?)/', _IA), _SCREEN_FILE],
    'devops': [re.compile(r'(^|/)(Dockerfile|docker-compose[^/]*|\.github/workflows/|\.gitlab-ci|\.circleci/|Jenkinsfile|k8s/|helm/|terraform/|deploy|Procfile|fly\.toml|vercel\.json|netlify\.toml)', _IA)],
    'writer': [re.compile(r'(^|/)(openapi|swagger)[^/]*\Z|(^|/)(routes?|api)/|(^|/)(package\.json|pyproject\.toml|Cargo\.toml|go\.mod)\Z|(^|/)(cli|bin|commands?)/', _IA)],
    'designer': [re.compile(r'(^|/)(screens?|pages?|views?)/', _IA), _SCREEN_FILE],
}
_IGNORED = re.compile(r'(^|/)(\.team|node_modules|dist|build|coverage|\.git)/|(^|/)(tests?|__tests__|spec|e2e)/|\.(test|spec)\.[a-z]+\Z|\.(md|txt|lock)\Z', _IA)
_GLOB_PARTS = {'**/': '(.*/)?', '**': '.*', '*': '[^/]*', '?': '[^/]'}


def matches(regexes, f):
    return any(r.search(f) for r in regexes)


def glob_re(g):
    return re.compile(''.join(_GLOB_PARTS.get(p, re.escape(p)) for p in re.split(r'(\*\*/|\*\*|\*|\?)', str(g))) + r'\Z')


def _plain_path(f):
    return re.sub(r'^\./', '', str(f).replace('\\', '/'))


def _no_line(f):
    return re.sub(r':[0-9]+(-[0-9]+)?\Z', '', f)


def read_config(team):
    """Project config `.team/team.json`: {"gates": {"always": ["qa"], "never": ["dba"], "paths": {"security": ["src/legacy/**"]}}}."""
    return (read_json(join(team, 'team.json')) if team else None) or {}


def _config_paths(config):
    ps = get(config, 'gates', 'paths')
    return ps if isinstance(ps, dict) else {}


def validate_config(c):
    e = []
    for k in ('always', 'never'):
        v = get(c, 'gates', k)
        if v is not None and not _list_of(v, lambda x: _one_of(x, GATES)):
            e.append(f"gates.{k}: a list of {', '.join(GATES)}")
    if 'code-reviewer' in arr(get(c, 'gates', 'never')):
        e.append('gates.never: code-reviewer always runs')
    for a, ps in _config_paths(c).items():
        if a not in TRIGGER_AGENTS or not _list_of(ps, is_str):
            e.append(f"gates.paths.{a}: one of {', '.join(TRIGGER_AGENTS)} → a list of globs")
    return e


def triggers_from(files, config=None, new_files=None):
    """files: repo-relative paths. Returns {gates, suggest, why}: gates for the story (code-reviewer always), agents to consider, the file behind each."""
    why = {}
    for f0 in arr(files):
        f = _plain_path(f0)
        for a, ps in _config_paths(config).items():
            if any(glob_re(p).match(f) for p in arr(ps)):
                why.setdefault(a, f)
        if _IGNORED.search(f):
            continue
        for a, regexes in TRIGGERS.items():
            if a == 'designer' and new_files is not None and f0 not in new_files:
                continue  # a new screen, not an edit
            if matches(regexes, f):
                why.setdefault(a, f)
    for a in arr(get(config, 'gates', 'always')):
        why.setdefault(a, 'team.json always')
    for a in arr(get(config, 'gates', 'never')):
        why.pop(a, None)
    return {'gates': ['code-reviewer', *[x for x in GATES if x != 'code-reviewer' and x in why]],
            'suggest': [a for a in TRIGGER_AGENTS if a in why and a not in GATES], 'why': why}


def changed_files(cwd):
    """The diff of the working tree against HEAD, untracked files included (new = untracked or added)."""
    git = lambda *args: git_lines(['-c', 'core.quotePath=false', *args], cwd)
    try:
        # --relative: paths from cwd and only its subtree (a project inside a monorepo sees its own diff).
        changed = git('diff', '--name-only', '--relative', 'HEAD')
        added = git('diff', '--name-only', '--relative', '--diff-filter=A', 'HEAD')
        untracked = git('ls-files', '--others', '--exclude-standard')
        return {'files': uniq([*changed, *untracked]), 'added': uniq([*added, *untracked])}
    except Exception:
        return {'files': [], 'added': []}


def apply_triggers(team, key, files, added=None):
    """After a builder's Handoff: the diff's gates join the story's (minus `skip`), its other agents go to `suggest`."""
    s = load_story(team, key)
    if not s or not arr(files):
        return []
    t = triggers_from(files, read_config(team), added)
    out = []
    gates = set(gates_of(s))
    for g in t['gates']:
        if g not in gates and g not in arr(s.get('skip')):
            gates.add(g)
            out.append(f"{s['key']} gate +{g} ({t['why'][g]})")
    suggest = set(arr(s.get('suggest')))
    for a in t['suggest']:
        if a not in suggest:
            suggest.add(a)
            out.append(f"{s['key']} consider {a} ({t['why'][a]})")
    if not out:
        return []
    s['gates'] = [g for g in GATES if g in gates]
    if suggest:
        s['suggest'] = [a for a in TRIGGER_AGENTS if a in suggest]
    write_story(team, s)
    return out


_LOCKFILE = re.compile(r'(^|/)(package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|bun\.lockb|go\.sum)\Z')


def note_outside(team, ticket, files, touched=lambda f: True):
    """The files a builder changed that no ticket of its story lists → the ticket's `outside`, for the orchestrator to settle before the gates.
    `touched(file)`: did this builder change it (the tree is shared with the user and with other agents)? Tests and docs are left out.
    A file noted before stays while it is still changed and unlisted, whoever hands back next."""
    s = load_story(team, story_key_of(ticket))
    t = _find(arr(get(s, 'tickets')), ticket)
    if not t or not arr(t.get('files')):
        return []
    norm = lambda f: _no_line(_plain_path(f)).rstrip('/')
    listed = [f for x in arr(s.get('tickets')) for f in arr(x.get('files'))] + [a.split('::')[0] for a in arr(get(s, 'contract', 'accept'))]
    listed = [p for p in map(norm, listed) if p]
    inside = lambda f: any(f == p or f.startswith(f'{p}/') or (re.search(r'[*?]', p) and glob_re(p).match(f)) for p in listed)
    noted = arr(t.get('outside'))
    out = [f for f in map(norm, arr(files)) if not _IGNORED.search(f) and not _LOCKFILE.search(f) and not inside(f) and (f in noted or touched(f))][:10]
    if out == noted:
        return []
    _set_or_drop(t, 'outside', out)
    write_story(team, s)
    return [f"{ticket} changed outside its files: {', '.join(out)}"] if out else []


def _set_or_drop(o, k, v):
    if v:
        o[k] = v
    else:
        o.pop(k, None)


def _drop(o, *keys):
    for k in keys:
        o.pop(k, None)


def _find(items, i):
    return next((x for x in items if get(x, 'id') == i), None)


_TREE_ROW = re.compile(r'([\s│├└─|+`-]*)([^\s│├└─#]+)/(?=\s|\Z)')


def tree_folders(text, root=None):
    """The folders ARCHITECTURE.md's Structure draws, as paths from the project root ([] = no file or no tree)."""
    sec = re.search(r'^## Structure\s*\n([\s\S]*?)(?=^## |\Z)', lf(text), re.M)
    block = re.search(r'```[^\n]*\n([\s\S]*?)```', sec[1] if sec else '')
    rows = [{'at': math.floor(len(m[1]) / 4 + 0.5), 'name': re.sub(r'^\./', '', m[2])} for m in (_TREE_ROW.match(x) for x in (block[1] if block else '').split('\n')) if m]
    # One first line above the rest is the project itself, unless it is a folder in it.
    top = [r for r in rows if r['at'] == 0]
    up = 1 if len(top) == 1 and len(rows) > 1 and rows[0]['at'] == 0 and not (root and exists(join(root, top[0]['name']))) else 0
    path, out = [], []
    for r in rows[up:]:
        path = [*path[:max(0, r['at'] - up)], r['name']]
        out.append('/'.join(path))
    return out


def note_folders(team, key, added, touched=lambda f: True):
    """Folders this builder added that the tree does not show, where it shows their neighbours → the story's `folders`: one line for ARCHITECTURE.md."""
    s, doc, root = load_story(team, key), join(team, 'ARCHITECTURE.md'), dirname(abspath(team))
    if not s or not exists(doc):
        return []
    tree = [x.split('/') for x in tree_folders(read_text(doc), root)]
    fits = lambda t, p: all(re.search(r'[<*…]', t[n]) or t[n] == x for n, x in enumerate(p))

    def known(d):
        try:
            return bool(run_git(['ls-tree', '-d', 'HEAD', '--', d], root).strip())
        except Exception:
            return True

    out = []
    # What another builder's hand-back noted stays until it is drawn or gone.
    seen = [f'{x}x' for x in arr(s.get('folders')) if exists(join(root, x))]
    for f in [*seen, *[x for x in (added or []) if not _IGNORED.search(x) and touched(x)]]:
        dirs = str(f).split('/')[:-1]
        n = next((i for i in range(len(dirs)) if not any(len(t) > i and fits(t, dirs[:i + 1]) for t in tree)), -1)
        if n < 0 or dirs[n].startswith('.'):
            continue
        if any(len(t) > n and fits(t, dirs[:n]) for t in tree):
            out.append('/'.join(dirs[:n + 1]))
    found = [f'{x}/' for x in uniq(out) if not known(x)][:10]
    if found == arr(s.get('folders')):
        return []
    _set_or_drop(s, 'folders', found)
    write_story(team, s)
    return [f"{key} new folders not in ARCHITECTURE.md: {', '.join(found)}"] if found else []


# ---- files ----
def stem(file, ext):
    name = basename(file)
    return name[:-len(ext)] if name.endswith(ext) and name != ext else name


def story_path(team, key):
    return join(team, 'stories', f'{key}.json')


def backlog_path(team):
    return join(team, 'backlog.json')


def read_json(f):
    try:
        with open(f, encoding='utf-8', errors='replace') as h:
            return parse_json(h.read())
    except (OSError, ValueError, RecursionError):
        return None


def write_aside(f, text, private=False):
    """Written aside, then renamed: another session never reads half a file. private: only the user may read it."""
    os.makedirs(dirname(f) or '.', exist_ok=True)
    tmp = f'{f}.{os.getpid()}.{threading.get_ident()}.tmp'
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600 if private else 0o666)
    with open(fd, 'w', encoding='utf-8', errors='replace', newline='') as h:
        h.write(text)
    os.replace(tmp, f)


def pretty(o):
    return json.dumps(o, ensure_ascii=False, indent=2)


def write_json(f, o):
    write_aside(f, pretty(o) + '\n')


_held = threading.local()


def with_lock(team, fn, wait=10000, stale=30000):
    """Read-change-write of the board, one process at a time: worktrees may share one git-ignored .team/ (triage batches)."""
    if getattr(_held, 'on', False):
        return fn()
    lock, end = join(team, '.lock'), time.monotonic() + wait / 1000
    while True:
        try:
            os.mkdir(lock)
            break
        except FileExistsError:
            try:
                age = time.time() - os.stat(lock).st_mtime
            except OSError:
                continue
            if age * 1000 > stale:
                _rmdir(lock)  # or another process took it
                continue
            if time.monotonic() > end:
                raise RuntimeError(f'{lock}: another session is writing the board, try again') from None
            time.sleep(0.025)
    _held.on = True
    try:
        return fn()
    finally:
        _held.on = False
        _rmdir(lock)


def _rmdir(d):
    try:
        os.rmdir(d)
    except OSError:
        pass


def empty_backlog():
    return {'v': 2, 'nextIssue': 1, 'sprint': {'current': None, 'next': None}, 'issues': []}


_MISSING = object()


def merge_backlog(base, ours, theirs):
    """Two branches that both take issues off the backlog conflict line by line, never by ID. Per field: the side that changed
    it wins; an issue one side took off stays off (its story holds it now); two different new values are for a person."""
    clash = []
    text = lambda x: _MISSING if x is _MISSING else dumps(x)
    same = lambda a, b: text(a) == text(b)

    def pick(b, o, t, at):
        if same(o, t) or same(t, b):
            return o
        if same(o, b):
            return t
        clash.append(at)
        return o

    base = base if isinstance(base, dict) else {}
    B, O, T = ({i['id']: i for i in arr(x.get('issues'))} for x in (base, ours, theirs))
    issues = []
    for i in uniq([*O, *T]):
        b, o, t = B.get(i), O.get(i), T.get(i)
        if b and (not o or not t):
            continue
        if not b and o and t and not same(o, t):
            clash.append(f'{i} (two new issues with one ID)')
            issues.append(o)
        elif not o or not t:
            issues.append(o or t)
        else:
            merged = {k: pick((b or {}).get(k, _MISSING), o.get(k, _MISSING), t.get(k, _MISSING), f'{i}.{k}') for k in uniq([*o, *t])}
            issues.append({k: v for k, v in merged.items() if v is not _MISSING})
    sprint = pick(base.get('sprint', _MISSING), ours.get('sprint', _MISSING), theirs.get('sprint', _MISSING), 'sprint')
    if clash:
        raise ValueError(f"backlog.json: both sides changed {', '.join(clash)}")
    out = {**theirs, **ours, 'nextIssue': max(ours.get('nextIssue') or 1, theirs.get('nextIssue') or 1), 'sprint': sprint, 'issues': issues}
    if sprint is _MISSING:
        del out['sprint']
    return out


SHARED = ['backlog.json', 'TASKS.md', 'ISSUES.md']


def resolve_backlog(team):
    """In a merge stopped by conflicts: settle the shared board files, leave every other file to the caller. Returns those left."""
    git = lambda *a: run_git(a, team, None)
    unmerged = lambda *a: [x for x in git('diff', '--name-only', '--diff-filter=U', *a).split('\n') if x]
    mine = [f for f in unmerged('--relative') if f in SHARED]

    def side(n):
        try:
            return parse_json(git('show', f':{n}:./backlog.json'))
        except Exception:
            return None

    def settle():
        if 'backlog.json' in mine:
            o, t = side(2), side(3)
            if not o or not t:
                raise ValueError('backlog.json: one side has no readable copy')
            m = merge_backlog(side(1), o, t)
            e = validate_backlog(m)
            if e:
                raise ValueError(f"backlog.json after the merge: {'; '.join(e)}")
            write_backlog(team, m)
        render_team(team)

    if mine:
        with_lock(team, settle)
        git('add', '--', *mine)
    return unmerged()


def _files_in(d, ext):
    return sorted(f for f in os.listdir(d) if f.endswith(ext)) if exists(d) else []


def read_board(team):
    d = join(team, 'stories')
    stories = [{'file': join(d, f), 'data': read_json(join(d, f)), 'mtime': os.stat(join(d, f)).st_mtime * 1000} for f in _files_in(d, '.json')]
    return {'team': team, 'stories': stories, 'backlog': read_json(backlog_path(team))}


def write_story(team, s):
    s['status'] = story_status(s)
    write_json(story_path(team, s['key']), s)


def write_backlog(team, b):
    write_json(backlog_path(team), b)


def all_issues(board):
    return [{**i, 'story': get(x['data'], 'key')} for x in board['stories'] for i in arr(get(x['data'], 'issues'))] \
        + [{**i, 'story': None} for i in arr(get(board['backlog'], 'issues'))]


def _tickets(board):
    return [t for x in board['stories'] for t in arr(get(x['data'], 'tickets'))]


def _num(iid):
    m = re.match(r'.([0-9]+)\Z', str(iid))
    return int(m[1]) if m else 0


# ---- views ----
GENERATED = '> Generated from `.team/stories/*.json` and `.team/backlog.json` by the plugin — do not edit; the hooks move statuses.'


def _rank(v, order):
    return order.index(v) if v in order else 9


def sprint_progress(board):
    cur = get(board['backlog'], 'sprint', 'current')
    if not cur:
        return None
    ts = [t for t in _tickets(board) if t.get('sprint') == cur.get('id') and t.get('status') != 'dropped']
    return {**cur, 'done': len([t for t in ts if t['status'] == 'done']), 'total': len(ts)}


def _sprint_line(sp):
    if not sp:
        return 'Sprint: none open'
    dates = f" · {sp['start']} → {sp.get('end') or '?'}" if sp.get('start') else ''
    goal = f" · {cell(sp['goal'], 120)}" if sp.get('goal') else ''
    return f"Sprint **{sp['id']}**{dates}{goal} · {sp['done']}/{sp['total']} tickets done"


def render_tasks(board):
    stories = sorted((x['data'] for x in board['stories'] if x['data']), key=lambda s: str(s.get('key')))
    running = [s for s in stories if s.get('status') != 'done']
    L = ['# Task board', '', GENERATED, '', _sprint_line(sprint_progress(board)), '']
    L += ['## Running', '', '| Story | Title | Status | Step | Round | Open blockers | Next |', '|---|---|---|---|---|---|---|']
    for s in running:
        L.append(f"| {label(s)} | {cell(s.get('title'), 60)} | {'blocked (cap)' if is_capped(s) else s.get('status')} | {cell(s.get('step'), 40)} | {round_of(s)} of {ROUND_CAP} "
                 f"| {' '.join(f['id'] for f in open_blocking(s)) or '–'} | {cell(s.get('next'), 200)} |")
    if not running:
        L.append('| – | | | | | | nothing open |')
    qs = []
    for s in running:
        for q in arr(s.get('questions')):
            text, options = q if get(q, 'q') is None else q['q'], get(q, 'options')
            qs.append(f"- {s['key']}: {cell(text, 200)}{f' ({cell(options, 80)})' if options else ''}")
    if qs:
        L += ['', '## Waiting on the user', '', *qs]
    # Done stories stay on the board until the sprint closes (then the archive has them).
    for s in stories:
        L += ['', f"## {label(s)} — {cell(s.get('title'), 60)} · {s.get('status')}", '', '| Ticket | Title | Owner | Status | Sprint | Depends on | Files |', '|---|---|---|---|---|---|---|']
        for t in arr(s.get('tickets')):
            fs = ' '.join(f['id'] for f in open_blocking(s) if f.get('owner') == t.get('id'))
            L.append(f"| {t.get('id')} | {cell(t.get('title'), 60)} | {t.get('owner')} | {t.get('status')}{f' ({fs})' if fs else ''} | {t.get('sprint') or '–'} "
                     f"| {' '.join(arr(t.get('depends'))) or '–'} | {cell(' '.join(arr(t.get('files'))), 120)} |")
        if not arr(s.get('tickets')):
            L.append('| – | no tickets | | | | | |')
    return '\n'.join(L) + '\n'


def render_issues(board):
    rows = sorted(all_issues(board), key=lambda i: (_rank(i.get('priority'), PRIORITIES), _rank(i.get('severity'), SEVERITIES), _num(i.get('id'))))
    nxt = get(board['backlog'], 'nextIssue')
    L = ['# Issues', '', GENERATED, '', f'Next ID: I{1 if nxt is None else nxt}', '',
         '| ID | Title | Type | Severity | Priority | Area | Status | Story | Source |', '|---|---|---|---|---|---|---|---|---|']
    for i in rows:
        where = i['story'] or (f"escaped {i['escaped']}" if i.get('escaped') else '–')
        L.append(f"| {i.get('id')} | {cell(i.get('title'), 60)} | {i.get('type')} | {i.get('severity') or '–'} | {i.get('priority') or '–'} | {i.get('area') or '–'} | {i.get('status')} | {where} | {cell(i.get('source'), 60)} |")
    if not rows:
        L.append('| – | none | | | | | | | |')
    return '\n'.join(L) + '\n'


def render_team(team):
    board = read_board(team)
    lines = archive_done(team, board)
    write_text(join(team, 'TASKS.md'), render_tasks(board))
    write_text(join(team, 'ISSUES.md'), render_issues(board))
    return lines


# ---- events (the hooks call these; each returns the lines to tell the session) ----
def load_story(team, key):
    s = read_json(story_path(team, key)) if key else None
    return s if s and not validate_story(s) else None


def _end_ticket(t, status, now):
    t['status'], t['closed'] = status, today(now)
    _drop(t, 'desc', 'built', 'outside')


def _end_issue(i, status, now):
    i['status'], i['closed'] = status, today(now)
    i.pop('desc', None)


def _close_ticket(s, t, now):
    """A done ticket drops its drafts; its issues in progress become fixed. Every ticket done → the story drops its run state,
    except the findings nobody fixed (rejected, deferred, non-blocking): later reviews read them and do not report them again."""
    _end_ticket(t, 'done', now)
    for i in arr(s.get('issues')):
        if i.get('ticket') == t['id'] and i.get('status') == 'in-progress':
            _end_issue(i, 'fixed', now)


def _compact_story(s, now):
    if story_status(s) != 'done':
        return
    _set_or_drop(s, 'findings', [f for f in arr(s.get('findings')) if f['status'] != 'fixed' and (not f['blocking'] or f['status'] in FINDING_CLOSED)])
    _drop(s, 'round', 'step', 'next', 'questions', 'verdicts', 'notes', 'desc', 'folders')
    s['closed'] = today(now)


def _save(team, s, now):
    _compact_story(s, now)
    write_story(team, s)
    render_team(team)


def _drop_as(as_):
    if as_ not in DROP_AS:
        raise ValueError(f"drop as one of {', '.join(DROP_AS)}")


def drop_story(team, key, as_, now=None):
    """The user's call that there is nothing to fix (debugger found no bug, a duplicate, won't fix): open tickets dropped,
    open issues closed as `as_`, the story closed. Run only on the user's word."""
    _drop_as(as_)
    s = load_story(team, key)
    if not s:
        raise ValueError(f'.team/stories/{key}.json: not found or invalid')
    if story_status(s) == 'done':
        raise ValueError(f'{key} is already done')
    out = []
    for t in arr(s.get('tickets')):
        if t['status'] != 'done':
            out.append(f"{t['id']} {t['status']} → dropped")
            _end_ticket(t, 'dropped', now)
    for i in arr(s.get('issues')):
        if i['status'] not in ISSUE_CLOSED:
            out.append(f"{i['id']} {i['status']} → {as_}")
            _end_issue(i, as_, now)
    _save(team, s, now)
    return [*out, f'{key} done (dropped as {as_})']


def drop_issue(team, iid, as_, now=None):
    """The same for one issue of a story; its ticket is dropped with the last open issue it was for."""
    _drop_as(as_)
    is_open = lambda i: get(i, 'id') == iid and i.get('status') not in ISSUE_CLOSED
    s = next((x['data'] for x in read_board(team)['stories'] if any(is_open(i) for i in arr(get(x['data'], 'issues')))), None)
    if not s:
        raise ValueError(f'{iid} is not an open issue of a story')
    i = _find(s['issues'], iid)
    t = _find(arr(s.get('tickets')), i.get('ticket')) if i.get('ticket') else None
    _end_issue(i, as_, now)
    if t and t['status'] not in OVER and all(x.get('ticket') != t['id'] or x['status'] in ISSUE_CLOSED for x in s['issues']):
        _end_ticket(t, 'dropped', now)
    _save(team, s, now)


# A new UI is seen before it is built: a page of working samples, then the user's pick (DESIGN.md, whose write archives the page).
OPTIONS_PAGE = 'design-options.html'
_UI_FILE = [
    re.compile(r'\.(tsx|jsx|vue|svelte|astro|css|scss|sass|less|a?xaml|storyboard|xib|qml|razor)\Z', _IA), re.compile(r'^(?!.*mail).*\.html?\Z', _IA), re.compile(r'(^|/)main\.dart\Z'), _SCREEN_FILE,
    re.compile(r'(^|/)(screens?|components?|widgets?|renderer|ui|styles?)(/[^.]*\Z|\Z)', _IA), re.compile(r'(^|/)(screens?|pages?|views?|components?|widgets?|renderer|ui)/.*\.(m?js|ts|dart|swift|kt)\Z', _IA)]


def _is_ui(f):
    x = _no_line(_plain_path(f))
    return not _IGNORED.search(x) and matches(_UI_FILE, x)


def _ui_block(team, s, t):
    """None = go: no UI file in the ticket, the user skipped it, the page was picked from, or the project has a UI already: any UI file in the
    repo, but in a `new` pipeline a UI ticket that is done (its first files may be a scaffold nobody chose)."""
    if t['status'] != 'todo' or not any(_is_ui(f) for f in arr(t.get('files'))):
        return None
    stories = [x['data'] for x in read_board(team)['stories'] if x['data']]
    if any(get(d, 'skip') == 'design-options' and get(d, 'by') == 'user' for x in stories for d in arr(x.get('decisions'))):
        return None
    if any(y.get('status') == 'done' and any(_is_ui(f) for f in arr(y.get('files'))) for x in stories for y in arr(x.get('tickets'))):
        return None
    old = join(team, 'archive')
    works = re.compile(r'<(script|button|input|select|a)\b|:(hover|active|checked)', _IA)
    page = any(f.startswith(OPTIONS_PAGE[:-5]) and works.search(read_text(join(old, f))) for f in _files_in(old, '.html'))
    if page and exists(join(team, 'DESIGN.md')):
        return None
    if s.get('pipeline') != 'new':
        try:
            files = git_lines(['-c', 'core.quotePath=false', 'ls-files', '--cached', '--others', '--exclude-standard'], dirname(abspath(team)))
            if any(not re.search(r'(^|/)docs?/', f, re.I) and _is_ui(f) for f in files):
                return None
        except Exception:
            return None  # no git: no opinion
    return (f"{t['id']} builds a new UI nobody has seen: designer makes .team/work/{OPTIONS_PAGE} (three working samples: things to press, not a wireframe), the user picks, DESIGN.md is written from the pick; "
            "then spawn the builder. The user says to skip it → a line in the story's `decisions`: {\"date\", \"by\": \"user\", \"text\": \"<their words>\", \"skip\": \"design-options\"}")


def spawn_block(team, ticket):
    """Before a builder's spawn: its story needs a contract (the acceptance tests the build must pass). None = go."""
    key = story_key_of(ticket)
    if not key:
        return None
    f, name, before = story_path(team, key), f'.team/stories/{key}.json', "before a builder's spawn"
    if not exists(f):
        return f'{ticket}: no {name} — create the story and its ticket (status todo) {before}'
    s = read_json(f)
    errs = ['not valid JSON'] if s is None else validate_story(s, f)
    if errs:
        return f"{name} is invalid ({'; '.join(errs[:3])}): fix it {before}"
    t = _find(arr(s.get('tickets')), ticket)
    if not t:
        return f'{ticket}: not a ticket of {name} — add it there (status todo) {before}'
    if t['status'] == 'dropped':
        return f'{ticket} was dropped by the user: open a new issue (and story) for new work'
    if story_status(s) == 'done':
        return None
    if not arr(get(s, 'contract', 'accept')):
        return f'{name} has no contract.accept: write the contract (scope; accept = the behaviour the user sees, checked by a test; out) {before}'
    if not arr(get(s, 'contract', 'out')):
        return f'{name} has no contract.out: name at least one thing near the request that will not be done {before}'
    again = re.search(r'^Approved:[^\r\n]*\brecheck\b[^\r\n]*', spec_text(team, key), re.M | re.A)
    if again:
        return f'.team/work/{key}.md says "{again[0]}": the spec changed after that part was approved. Settle it with the user (fix the part, or keep it), put its date back, then spawn the builder'
    return _ui_block(team, s, t)


def set_ticket(team, tid, to, now=None):
    """The user moves a ticket by hand; its issues follow. Reopened work needs its gates again. Run only on the user's word."""
    if to not in TICKET_STATUSES:
        raise ValueError(f"status one of {', '.join(TICKET_STATUSES)}")
    s = load_story(team, story_key_of(tid))
    t = _find(arr(get(s, 'tickets')), tid)
    if not t:
        raise ValueError(f'{tid}: no such ticket, or its story is invalid')
    if t['status'] == to:
        return [f'{tid} is {to} already']
    out = [f"{tid} {t['status']} → {to}"]
    issues = [i for i in arr(s.get('issues')) if i.get('ticket') == tid]
    if to in OVER:
        end = 'fixed' if to == 'done' else 'wontfix'
        for i in issues:
            if i['status'] not in ISSUE_CLOSED:
                out.append(f"{i['id']} {i['status']} → {end}")
                _end_issue(i, end, now)
        _end_ticket(t, to, now)
    else:
        if t['status'] in OVER:
            _drop(s, 'verdicts', 'closed')
            for x in (t, *issues):
                x.pop('closed', None)
        status = 'open' if to == 'todo' else 'in-progress'
        for i in issues:
            if i['status'] != status:
                out.append(f"{i['id']} {i['status']} → {status}")
                i['status'] = status
        t['status'] = to
        t.pop('built', None)
    _save(team, s, now)
    return out


def on_spawn(team, agent, ticket):
    """Spawn of a builder (developer, dba, devops) for a ticket → doing; its issues → in-progress."""
    key = story_key_of(ticket)
    if role(agent) not in BUILDERS or not key:
        return []
    s = load_story(team, key)
    t = _find(arr(get(s, 'tickets')), ticket)
    if not t:
        return [f'{ticket}: not a ticket of .team/stories/{key}.json — create it there (status todo) before the spawn']
    if t['status'] == 'dropped':
        return []
    out = []
    if t['status'] != 'doing':
        out.append(f"{t['id']} {t['status']} → doing")
        t['status'] = 'doing'
        t.pop('closed', None)
    t['built'] = False
    for i in arr(s.get('issues')):
        if i.get('ticket') == t['id'] and i['status'] in ('new', 'open', 'needs-info'):
            i['status'] = 'in-progress'
            out.append(f"{i['id']} → in-progress")
    write_story(team, s)
    return out


def gates_of(s):
    return arr(s.get('gates')) or ['code-reviewer']


def _gates_passed(s):
    """Every required gate's last verdict PASS and no open blocker → built tickets done, and the story with them."""
    return all(get(s, 'verdicts', g, 'v') == 'PASS' and (g != 'code-reviewer' or get(s, 'verdicts', g, 'round') == round_of(s)) for g in gates_of(s)) and not open_blocking(s)


def _close_passed(s, now):
    out = []
    if _gates_passed(s):
        for x in arr(s.get('tickets')):
            if x['status'] == 'doing' and x.get('built'):
                _close_ticket(s, x, now)
                out.append(f"{x['id']} doing → done")
        if story_status(s) == 'done':
            _compact_story(s, now)
            out.append(f"{s['key']} done")
    return out


def close_cleared(team, key, now=None):
    """After the orchestrator writes findings: a conceded challenge (`rejected`) can clear the last blocker after the gate's PASS."""
    def go():
        s = load_story(team, key)
        if not s or story_status(s) == 'done':
            return []
        out = _close_passed(s, now)
        if out:
            write_story(team, s)
        return out
    return with_lock(team, go)


def on_handoff(team, agent, ticket=None, story=None, status=None, verdict=None, checks=None, session=None, now=None):
    """A specialist's Handoff: a builder's `Status: blocked` → blocked, `done` → built, and the first `done` after a FAIL at
    this round is a new fix batch (round + 1; the batch's other builders add nothing); a gate's `Verdict:` → the story's
    verdicts at its round; FAIL → done tickets with an open blocking finding (or the brief's ticket) back to doing;
    `PASS (not run: …)` → NOT-RUN with its checks: it replaces a FAIL and closes nothing until the user accepts it;
    every required gate's last verdict PASS (code-reviewer's at this round: it reviews each fix batch's diff) and no
    open blocker → built tickets done."""
    r = role(agent)
    s = load_story(team, story or story_key_of(ticket))
    if not s or (story_status(s) == 'done' and verdict != 'FAIL'):  # a closed story only reopens on a FAIL
        return []
    out, tickets, key = [], arr(s.get('tickets')), s['key']
    t = _find(tickets, ticket) if ticket else None
    # With a ticket dba builds: its own word never passes the dba gate, which another run gives.
    if r == 'dba' and t:
        verdict = None
    if r in BUILDERS and t:
        rnd = round_of(s)
        if status == 'done':
            if any(get(x, 'v') == 'FAIL' and get(x, 'round') == rnd for x in (s.get('verdicts') or {}).values()):
                s['round'] = rnd + 1
                out.append(f"{key} round {s['round']} of {ROUND_CAP}")
            elif get(s, 'verdicts', 'code-reviewer', 'round') == rnd:
                del s['verdicts']['code-reviewer']  # built after its PASS: that diff is unreviewed
            if get(s, 'verdicts', 'qa', 'trivial'):
                del s['verdicts']['qa']  # it spoke for the earlier diff only
        if status == 'blocked' and t['status'] == 'doing':
            t['status'] = 'blocked'
            out.append(f"{t['id']} doing → blocked")
        if status == 'done' and t['status'] == 'doing':
            t['built'] = True
        if status == 'needs-input' and t.get('built') is False:
            del t['built']  # handed back, not built: the next review notes it
    rnd = round_of(s)
    if r in GATES and verdict == 'NOT-RUN':
        v = {'v': verdict, 'round': rnd, 'checks': str(checks or '')[:200] or 'not named'}
        if session:
            v['session'] = session
        s['verdicts'] = {**(s.get('verdicts') or {}), r: v}
        out.append(f"{key} {r} PASS, not run: {v['checks']}")
    if r in GATES and verdict in ('PASS', 'FAIL'):
        v = {'v': verdict, 'round': rnd}
        # The tickets this PASS saw handed back but not built: drift_team tells them. A ticket handed back later is not in it: nobody reviewed it.
        unbuilt = [x['id'] for x in tickets if x['status'] == 'doing' and x.get('built') is None] if r == 'code-reviewer' and verdict == 'PASS' else []
        if unbuilt:
            v['unbuilt'] = unbuilt
        s['verdicts'] = {**(s.get('verdicts') or {}), r: v}
        out.append(f'{key} {r} {verdict} at round {rnd}')
        if verdict == 'FAIL':
            owners = {f['owner'] for f in open_blocking(s) if f.get('owner')}
            if t:
                owners.add(t['id'])
            for x in tickets:
                if x['id'] in owners:
                    if x['status'] == 'done':
                        x['status'] = 'doing'
                        x.pop('closed', None)
                        out.append(f"{x['id']} done → doing")
                    x['built'] = False
    out += _close_passed(s, now)
    write_story(team, s)
    return out


def accept_gate(team, key, gate, now=None):
    """The user accepts a gate's `PASS (not run: …)` as PASS: the same event as the gate's Handoff, then the views."""
    def go():
        out = on_handoff(team, f'technical-team:team-{gate}', story=key, status='done', verdict='PASS', now=now)
        return [*out, *render_team(team)] if out else out
    return with_lock(team, go)


def accept_trivial(team, key, reason, now=None):
    """qa PASS without a run, for a trivial change (run-kit § The flow 5): only after code-reviewer passed this diff, never in place of
    what qa itself said about it. The reason stays in `decisions`; the next build ends the PASS."""
    reason = ' '.join(str(reason or '').split())[:200]
    if not reason:
        raise ValueError('--trivial needs a reason: what changed, and why nothing else is affected')

    def go():
        s = load_story(team, key)
        if not s or story_status(s) == 'done':
            raise ValueError(f'{key} is not an open story')
        rnd, qa = round_of(s), get(s, 'verdicts', 'qa') or {}
        if get(s, 'verdicts', 'code-reviewer', 'v') != 'PASS' or get(s, 'verdicts', 'code-reviewer', 'round') != rnd:
            raise ValueError(f'code-reviewer has not passed {key} at round {rnd}: it confirms that the change is trivial first')
        if qa.get('v') == 'NOT-RUN':
            raise ValueError(f"qa could not run: {qa.get('checks')}. That is the user's call: accept {key} qa")
        if qa.get('v') == 'FAIL' and qa.get('round') == rnd:
            raise ValueError(f'qa said FAIL at round {rnd}: fix it first')
        s['verdicts']['qa'] = {'v': 'PASS', 'round': rnd, 'trivial': reason}
        s['decisions'] = [*arr(s.get('decisions')), {'date': today(now), 'by': 'orchestrator', 'text': f'qa not run, trivial change: {reason}'}]
        out = [f'{key} qa PASS at round {rnd}, trivial: {reason}', *_close_passed(s, now)]
        write_story(team, s)
        return [*out, *render_team(team)]
    return with_lock(team, go)


def unclosed(board):
    """Stories whose tickets were all started and that are still open, each with why. `ask` = only checks not run are left: the user's call."""
    out = []
    for x in board['stories']:
        s = x['data']
        live = [t for t in arr(get(s, 'tickets')) if t.get('status') != 'dropped']
        if not live or story_status(s) == 'done' or any(t['status'] == 'todo' for t in live):
            continue
        if not s.get('verdicts') and any(t['status'] == 'doing' and t.get('built') is False for t in live):
            continue  # its first build still runs
        why, not_run, rnd = [], [], round_of(s)
        for t in live:
            if t['status'] == 'blocked':
                why.append(f"{t['id']} blocked")
            elif t['status'] == 'doing' and (t.get('built') is None or (t['built'] is False and _gates_passed(s))):
                why.append(f"{t['id']}: no builder handed it back `done` since it was last sent to build")
        if open_blocking(s):
            why.append(f"open {' '.join(f['id'] for f in open_blocking(s))}")
        for g in gates_of(s):
            v = get(s, 'verdicts', g)
            if not v:
                why.append(f'{g} has not run')
            elif v.get('v') == 'FAIL':
                why.append(f"{g} FAIL at round {v.get('round')}")
            elif g == 'code-reviewer' and v.get('round') != rnd:
                why.append(f'{g} has not seen round {rnd}')
            elif v.get('v') == 'NOT-RUN':
                not_run.append({'gate': g, 'checks': v.get('checks'), 'session': v.get('session'), 'asked': bool(v.get('asked'))})
        out.append({'story': s['key'], 'ask': not why and bool(not_run), 'notRun': not_run, 'why': [*why, *[f"{n['gate']} did not run: {n['checks']}" for n in not_run]]})
    return out


def unclosed_text(u):
    ask = ''
    if u['ask']:
        accept = ', '.join(f"`team_state.py accept {u['story']} {n['gate']}`" for n in u['notRun'])
        ask = f' → ask the user: accept ({accept}), run the rest, or keep it open'
    return f"{u['story']} built, not closed: {' · '.join(u['why'])}{ask}"


def ask_not_run(team, session, **lock):
    """At the end of a turn: the checks not run that this session has not been told to ask about yet; told once."""
    due = lambda: [u for u in unclosed(read_board(team)) if u['ask'] and any(not n['asked'] and n['session'] == session for n in u['notRun'])]

    def go():
        out = []
        for u in due():
            s = load_story(team, u['story'])
            for n in u['notRun']:
                s['verdicts'][n['gate']]['asked'] = True
            write_story(team, s)
            out.append(unclosed_text(u))
        return out
    return with_lock(team, go, **lock) if session and due() else []


# ---- reports ----
def stalled(board, now=None):
    now = now_ms() if now is None else now
    return [{'ticket': t['id'], 'hours': int((now - x['mtime']) // HOUR)} for x in board['stories'] for t in arr(get(x['data'], 'tickets'))
            if t.get('status') == 'doing' and now - x['mtime'] > STALL_HOURS * HOUR]


def _utc_ms(date):
    try:
        return datetime.strptime(date, '%Y-%m-%d').replace(tzinfo=timezone.utc).timestamp() * 1000
    except (TypeError, ValueError):
        return math.inf


def report(team, now=None):
    now = now_ms() if now is None else now
    board = read_board(team)
    by = lambda st: [t['id'] for t in _tickets(board) if t.get('status') == st]
    sp, st = sprint_progress(board), stalled(board, now)
    live = [i for i in all_issues(board) if i.get('status') not in ISSUE_CLOSED]
    p1 = [i['id'] for i in live if i.get('priority') == 'P1']
    risks = [i['id'] for i in live if i.get('type') == 'risk']
    signals = []
    if by('blocked'):
        signals.append(f"blocked: {' '.join(by('blocked'))}")
    if st:
        signals.append(f"stalled: {' '.join(str(x['ticket']) + ' ' + str(x['hours']) + 'h' for x in st)}")
    if sp and sp.get('end') and _utc_ms(sp['end']) + DAY <= now:
        signals.append(f"sprint {sp['id']} ended {sp['end']}")
    if risks:
        signals.append(f"open risks: {' '.join(risks)}")
    return {'sprint': sp, 'done': by('done'), 'doing': by('doing'), 'blocked': by('blocked'), 'todo': by('todo'), 'stalled': st, 'p1': p1, 'risks': risks, 'signals': signals,
            'unclosed': [unclosed_text(u) for u in unclosed(board)]}


def _recent_commits(cwd):
    try:
        rows = git_lines(['log', f'--since={SCAN_DAYS}.days', '--format=%h%x09%s', '-n', '2000'], cwd)
        return [dict(zip(('hash', 'subject'), x.split('\t', 1))) for x in rows]
    except Exception:
        return []


def drift_team(team, commits=None):
    """Where the board disagrees with its views, its own rules or git, now. Read-only."""
    out = []
    add = lambda file, kind, text: out.append({'file': file, 'kind': kind, 'text': text})
    board = read_board(team)
    # One line a document; `docs` lists them all.
    docs = docs_drift(team, board)
    for f in uniq(d['file'] for d in docs):
        ps = [d for d in docs if d['file'] == f]
        add(f, 'document', f"{ps[0]['text']}{f' (+{len(ps) - 1}: team_state.py docs)' if len(ps) > 1 else ''}")
    if not board['stories'] and not board['backlog']:
        return out
    for f, render in (('TASKS.md', render_tasks), ('ISSUES.md', render_issues)):
        if exists(join(team, f)) and lf(read_text(join(team, f))) != render(board):
            add(f, 'view-stale', f'{f} differs from the view of the JSON (edited by hand, or written around the hook)')
    for x in board['stories']:
        s, f = x['data'], f"stories/{basename(x['file'])}"
        if not s:
            add(f, 'invalid-json', 'not valid JSON')
            continue
        for m in validate_story(s, x['file']):
            add(f, 'schema', m)
        if s.get('status') != story_status(s):
            add(f, 'story-status', f"{s.get('key')} {s.get('status')}, its tickets say {story_status(s)}")
        for t in arr(s.get('tickets')):
            fs = [g['id'] for g in open_blocking(s) if g.get('owner') == t.get('id')]
            if t.get('status') == 'done' and fs:
                add(f, 'ticket-done-blocker', f"{t['id']} done with open {' '.join(fs)}")
            # `built: false` = its builder still runs.
            if t.get('status') == 'doing' and t.get('built') is None and _gates_passed(s) and t['id'] in arr(get(s, 'verdicts', 'code-reviewer', 'unbuilt')):
                add(f, 'ticket-not-built', f"{t['id']} still doing though every gate passed: its builder never handed back `done` (a `needs-input` leaves it open). "
                    'Settle what it asked; then its `done` and a new review close it, or the user sets it done')
    if board['backlog']:
        for m in validate_backlog(board['backlog']):
            add('backlog.json', 'schema', m)
    issues, ids = all_issues(board), {}
    for i in issues:
        iid = str(i.get('id'))
        if iid in ids:
            add(f"stories/{i['story']}.json" if i['story'] else 'backlog.json', 'duplicate-id', f"{iid} also in {ids[iid] or 'backlog'}")
        ids[iid] = i['story']
    top, nxt = max([0, *[_num(i.get('id')) for i in issues]]), get(board['backlog'], 'nextIssue')
    if is_int(nxt) and nxt <= top:
        add('backlog.json', 'next-id', f'nextIssue {nxt} ≤ I{top}')
    log = _recent_commits(dirname(team) or '.') if commits is None else commits
    for i in issues:
        if i.get('status') not in ISSUE_CLOSED and i.get('status') != 'in-progress':
            names = re.compile(rf"(^|[^A-Za-z0-9-]){re.escape(str(i.get('id')))}(?![0-9A-Za-z-])")
            hit = next((c for c in log if names.search(c.get('subject') or '')), None)
            if hit:
                add('ISSUES.md', 'issue-open-committed', f"{i['id']} {i['status']}, commit {hit['hash']} names it")
    return out


# ---- commands ----
def from_issue(team, ids):
    """Several issues → one story and one ticket named after the first: one build, one round of gates, closed together."""
    return with_lock(team, lambda: _take_issues(team, uniq([ids] if is_str(ids) else ids)))


def _take_issues(team, ids):
    key, b, own = ids[0], read_json(backlog_path(team)), []
    for x in ids:
        i = _find(arr(get(b, 'issues')), x)
        if not i:
            raise ValueError(f'{x} is not in .team/backlog.json (an issue of a story is fixed in its story)')
        if i['status'] in ISSUE_CLOSED:
            raise ValueError(f"{x} is {i['status']}")
        if i['type'] == 'check':
            raise ValueError(f'{x} is a check: nothing to build, so no story. Run the check and report it; a defect it finds is a new issue')
        own.append(i)
    title, more = own[0]['title'], len(own) - 1
    if more:
        title = f"{_cut(title, LIMITS['titleWords'] - 2)[:LIMITS['title'] - 9].strip()} +{more} more"
    if not KEY_RE.match(key):
        raise ValueError(f'{key} cannot be a story key')
    if exists(story_path(team, key)):
        raise ValueError(f'stories/{key}.json exists')
    t = {'id': f'{key}-T1', 'title': title, 'owner': 'developer', 'status': 'todo', 'files': uniq(_no_line(f) for x in own for f in arr(x.get('files')))}
    if get(b, 'sprint', 'current'):
        t['sprint'] = b['sprint']['current'].get('id')
    s = {'v': 2, 'key': key, 'title': title, 'area': own[0].get('area'), 'status': 'todo', 'step': 'intake', 'next': 'intake: the contract; then the debugger, or the owner when the cause is shown',
         'round': 0, 'gates': ['code-reviewer'], 'tickets': [t], 'issues': [{**x, 'ticket': t['id']} for x in own]}
    if not s['area']:
        del s['area']
    b['issues'] = [x for x in b['issues'] if x.get('id') not in ids]
    write_story(team, s)
    write_backlog(team, b)
    render_team(team)
    return s


def close_sprint(team, remove=False, now=None):
    return with_lock(team, lambda: _end_sprint(team, remove, now))


def _end_sprint(team, remove, now):
    board = read_board(team)
    b = board['backlog'] or empty_backlog()
    sid = get(b, 'sprint', 'current', 'id') or f'closed-{today(now)}'
    lines = []
    archive_done(team, board)
    for x in board['stories']:
        s = x['data']
        if not s or story_status(s) != 'done':
            continue
        lines += [{'id': t['id'], 'story': s['key'], **pick(t, ('title', 'status', 'priority', 'closed'))} for t in arr(s.get('tickets'))]
        lines += [{'id': i['id'], 'story': s['key'], **pick(i, ('title', 'type', 'priority', 'status', 'closed'))} for i in arr(s.get('issues'))]
        lines += [{'id': f"{s['key']}#{f['id']}", 'story': s['key'], 'title': f.get('title'), 'type': 'finding', **pick(f, ('severity', 'status', 'file'))} for f in arr(s.get('findings'))]
        os.unlink(x['file'])
    lines += [pick(i, ('id', 'title', 'type', 'priority', 'status', 'closed')) for i in arr(b.get('issues')) if i['status'] in ISSUE_CLOSED]
    b['issues'] = [i for i in arr(b.get('issues')) if i['status'] not in ISSUE_CLOSED]
    if not remove and lines:
        os.makedirs(join(team, 'archive'), exist_ok=True)
        append_text(join(team, 'archive', f'{sid}.jsonl'), ''.join(dumps({k: v for k, v in x.items() if v is not None}) + '\n' for x in lines))
    b['sprint'] = {'current': get(b, 'sprint', 'next') or None, 'next': None}
    write_backlog(team, b)
    render_team(team)
    return {'sprint': sid, 'closed': len(lines), 'archived': not remove}


# ---- the hand-written documents: work/<KEY>.md, ARCHITECTURE.md, DESIGN.md (templates/core/) ----
PARTS = {
    'story': {'Spec': ['Purpose', 'Goals', 'Acceptance criteria', 'Out of scope', 'Replaces', 'Risks', 'Assumptions'], 'Design': ['Approach', 'Contracts', 'Data'], 'Screens': ['Flow', 'Layout', 'States'], 'Decisions': []},
    'architecture': {k: [] for k in ('Tech stack', 'Structure', 'Design pattern', 'Conventions', 'Commands', 'Decisions')},
    'design': {k: [] for k in ('Style', 'Foundations', 'Components', 'Layout', 'Motion', 'Patterns', 'Wording', 'Accessibility', 'Decisions')},
}
DOC_LINES = {'story': 250, 'architecture': 120, 'design': 150}
MAX_ACS = 12
_AC_RE = re.compile(r'\s*[-*] +(AC[0-9]+)\b', re.A)
_HEAD_RE = re.compile(r'#{2,3} ')


def doc_of(file):
    """Which document a path is: {team, kind, name}, or None."""
    m = re.match(r'((?:.*/)?\.team)/(work/([^/]+)\.md|ARCHITECTURE\.md|DESIGN\.md)\Z', str(file).replace('\\', '/'))
    return m and {'team': m[1], 'name': m[2], 'kind': 'story' if m[3] else 'design' if m[2] == 'DESIGN.md' else 'architecture'}


def _order(have, want, at):
    """"Spec, Goals" in order: what is missing, not in the template, or out of place."""
    p = [f'{at}no "{x}"' for x in want if x not in have]
    p += [f'{at}"{x}" is not in the template: put it where it belongs' for x in have if x not in want]
    p += [f'{at}"{x}" twice' for n, x in enumerate(have) if have.index(x) != n]
    if not p and uniq(have) != want:
        p.append(f"{at}order is {' · '.join(want)}")
    return p


# A backticked path: has a folder, and a file extension or a closing slash; not a URL, a route, a package or a placeholder.
_PATH_RE = re.compile(r'`((?:[\w.()\[\]-]+/)+[\w.()\[\]-]*)(?::[\w.-]+)?`', re.A)


def _is_path(x):
    return x.endswith('/') or re.search(r'\.[a-z][a-z0-9]{0,7}\Z', x, _IA)


def doc_problems(kind, text, root=None):
    parts, p, lines = PARTS[kind], [], lf(text).split('\n')
    heads, fence, dead, acs = [], False, [], []
    for n, line in enumerate(lines):
        was = fence
        if re.match(r'\s*```', line):
            fence = not fence
        h = None if was or fence else re.match(r'(#{2,3}) +(.+?)\s*\Z', line)
        if h:
            heads.append({'level': len(h[1]), 'name': h[2], 'text': []})
        elif heads:
            heads[-1]['text'].append(line)
        if len(line) > LIMITS['line']:
            p.append(f"line {n + 1}: {len(line)} characters (max {LIMITS['line']})")
        if was or fence:
            continue
        ac = _AC_RE.match(line)
        if ac and heads and heads[-1]['name'] == 'Acceptance criteria':
            acs.append(ac[1])
        if root and kind != 'story':
            dead += [x for x in _PATH_RE.findall(line) if _is_path(x) and not exists(join(root, x))]
    if fence:
        p.append('a ``` block is not closed')
    tops = [h['name'] for h in heads if h['level'] == 2]
    p += _order(tops, list(parts), '')
    for i, h in enumerate(heads):
        filled = any(x.strip() for x in h['text'])
        if h['level'] != 2:
            if not filled:
                p.append(f'"{h["name"]}" is empty: write none')
            continue
        end = next((n for n in range(i + 1, len(heads)) if heads[n]['level'] == 2), len(heads))
        subs = [x['name'] for x in heads[i + 1:end]]
        if not filled and not subs:
            p.append(f'"{h["name"]}" is empty: write none')
        # Design and Screens a story does not need are one line: none.
        none = not subs and h['name'] != 'Spec' and re.match(r'none\b', '\n'.join(h['text']).strip(), _IA)
        if parts.get(h['name']) and not none:
            p += _order(subs, parts[h['name']], f"{h['name']}: ")
    if kind == 'story':
        if 'Spec' in tops and not acs:
            p.append('no acceptance criterion (`- AC1: <condition>, <action> → <visible result>`)')
        if len(acs) > MAX_ACS:
            p.append(f'{len(acs)} acceptance criteria (max {MAX_ACS}): split the story')
        p += [f'{x} twice' for x in uniq(y for n, y in enumerate(acs) if acs.index(y) != n)]
        p += _replaces_problems(text, root)
    size = len(lines) - (1 if lines[-1] == '' else 0)
    if size > DOC_LINES[kind]:
        p.append(f'{size} lines (max {DOC_LINES[kind]}): keep what new code must follow')
    if dead:
        p.append(f"no such file: {', '.join(uniq(dead))}")
    return p


def _replaces_problems(text, root):
    r = replaces_of(text)
    p = [f'Replaces: "{x}" is not `- <KEY> AC2, AC3: <why>` or `- <KEY> all: <why>`' for x in r['bad']]
    for x in r['list'] if root else []:
        old = join(root, '.team', 'archive', f"{x['key']}.md")
        if not exists(old):
            live = exists(join(root, '.team', 'work', f"{x['key']}.md"))
            p.append(f"Replaces: no .team/archive/{x['key']}.md{' (its story is open: change that spec instead)' if live else ''}")
            continue
        has = [a['id'] for a in _ac_lines(read_text(old))]
        gone = [a for a in arr(x['acs']) if a not in has]
        if gone:
            p.append(f"Replaces: {x['key']} has no {', '.join(gone)}")
    return p


def _ac_lines(text):
    """The ACs of a spec, each with the lines it takes (a wrapped AC goes on in indented lines)."""
    out, on, cur = [], False, None
    for n, line in enumerate(lf(text).split('\n')):
        if _HEAD_RE.match(line):
            on, cur = bool(re.match(r'### +Acceptance criteria\s*\Z', line)), None
            continue
        m = _AC_RE.match(line) if on else None
        if m:
            cur = {'id': m[1], 'from': n, 'to': n}
            out.append(cur)
        elif cur and re.match(r'\s+\S', line):
            cur['to'] = n
        else:
            cur = None
    return out


def replaces_of(text):
    """`### Replaces` of a spec: what it takes over from the specs in archive/. Only the exact forms count, for the hook deletes by them."""
    items, bad, on = [], [], False
    for line in lf(text).split('\n'):
        if _HEAD_RE.match(line):
            on = bool(re.match(r'### +Replaces\s*\Z', line))
            continue
        item = re.match(r'\s*[-*] +(.+?)\s*\Z', line) if on else None
        if not item or re.match(r'(none\b|<)', item[1], _IA):
            continue
        m = re.match(r'([A-Z][A-Z0-9]{1,5}(?:-[0-9]+)?) (all|AC[0-9]+(?:, ?AC[0-9]+)*)(?::.*)?\Z', item[1])
        if m:
            items.append({'key': m[1], 'acs': None if m[2] == 'all' else re.split(', ?', m[2])})
        else:
            bad.append(item[1])
    return {'list': items, 'bad': bad}


def _apply_replaces(team, file):
    """A finished story takes the ACs it replaced out of the old spec; a spec with no AC left is deleted: archive/ holds what the product does now."""
    out = []
    for r in replaces_of(read_text(file))['list']:
        key, acs, old = r['key'], r['acs'], join(team, 'archive', f"{r['key']}.md")
        if not exists(old):
            continue
        text = lf(read_text(old))
        has = _ac_lines(text)
        go = [x for x in has if acs is None or x['id'] in acs]
        if acs is None or (go and len(go) == len(has)):
            os.unlink(old)
            out.append(f'archive/{key}.md deleted (replaced)')
        elif go:
            write_text(old, '\n'.join(x for n, x in enumerate(text.split('\n')) if not any(g['from'] <= n <= g['to'] for g in go)))
            out.append(f"archive/{key}.md: {', '.join(x['id'] for x in go)} removed (replaced)")
    return out


def docs_drift(team, board=None):
    """Every hand-written document of the project, as drift lines; plus a story's file with no story."""
    board = board or read_board(team)
    out, root = [], dirname(abspath(team))
    stories = {stem(x['file'], '.json'): x['data'] for x in board['stories']}
    for f in ['ARCHITECTURE.md', 'DESIGN.md', *[f'work/{x}' for x in _files_in(join(team, 'work'), '.md')]]:
        if not exists(join(team, f)):
            continue
        out += [{'file': f, 'kind': 'document', 'text': x} for x in doc_problems(doc_of(f'.team/{f}')['kind'], read_text(join(team, f)), root)]
        key = stem(f, '.md')
        if f.startswith('work/') and stories.get(key) and _partly(stories[key]):
            out.append({'file': f, 'kind': 'partly-dropped', 'text': f'some tickets were dropped: take what was not built out of its ACs and Replaces, then team_state.py settle {key}'})
        if f.startswith('work/') and key not in stories:
            out.append({'file': f, 'kind': 'no-story', 'text': f"no .team/stories/{key}.json: its story is gone, archive or delete the file on the user's word"})
    return out


def _to_archive(team, file, sub=''):
    """Into .team/archive/, never over a file already there."""
    src, (name, ext) = join(team, 'work', file), os.path.splitext(file)
    if not exists(src):
        return None
    d = join(team, 'archive', sub) if sub else join(team, 'archive')
    os.makedirs(d, exist_ok=True)
    to, n = file, 2
    while exists(join(d, to)):
        to, n = f'{name}-{n}{ext}', n + 1
    os.rename(src, join(d, to))
    return to


# A done story's file leaves work/; every render does it, so no agent has to remember. Built → archive/, after it took over what it replaces;
# dropped with nothing built → archive/dropped/, and the old specs stay. Partly dropped → it waits in work/ (docs_drift says so): its ACs and
# Replaces may name work nobody did, and only a person can tell. `settle` files it once they are right.
def _partly(s):
    return story_status(s) == 'done' and all(any(t.get('status') == st for t in arr(s.get('tickets'))) for st in OVER)


def settle_spec(team, key):
    f = f'{key}.md'
    if not KEY_RE.match(key) or not exists(join(team, 'work', f)):
        raise ValueError(f'no .team/work/{f}')
    x = next((y for y in read_board(team)['stories'] if stem(y['file'], '.json') == key), None)
    if x and not (x['data'] and _partly(x['data'])):
        raise ValueError(f'{key} is not a done story with dropped tickets: the hook files its spec')
    return [*_apply_replaces(team, join(team, 'work', f)), f'work/{f} → archive/{_to_archive(team, f)}']


def archive_done(team, board=None):
    out = []
    for x in (board or read_board(team))['stories']:
        s, f = x['data'], f"{stem(x['file'], '.json')}.md"
        if not s or story_status(s) != 'done' or not exists(join(team, 'work', f)) or _partly(s):
            continue
        built = any(t.get('status') == 'done' for t in arr(s.get('tickets')))
        if built:
            out += _apply_replaces(team, join(team, 'work', f))
        _to_archive(team, f, '' if built else 'dropped')
    return out


def archive_options(team):
    return _to_archive(team, OPTIONS_PAGE)


# ---- migrate a ≤0.43 workspace (items/*.json, TASKS.md, ISSUES.md, STATE.md) to stories/ + backlog.json ----
def _tables(md):
    out, cur, h2 = [], None, None
    for line in lf(md).split('\n'):
        h = re.match(r'##\s+(.*)\Z', line)
        if h or not re.match(r'\s*\|', line):
            h2, cur = h[1] if h else h2, None
            continue
        cells = [c.strip().replace('`', '') for c in re.sub(r'^\||\|\Z', '', line.strip()).split('|')]
        if all(re.match(r':?-+:?\Z', c) for c in cells):
            continue
        if cur is None:
            cur = {'h2': h2 or '', 'head': [c.lower() for c in cells], 'rows': []}
            out.append(cur)
        else:
            cur['rows'].append({k: cells[i] if i < len(cells) else '' for i, k in enumerate(cur['head'])})
    return out


def _cut(s, n):
    return ' '.join(re.sub(r'[`<>]', '', str(s or '')).split()[:n])


def _items(v):
    return [x for x in re.split(r'[,\s]+', str(v or '')) if x and x not in ('–', '-')]


def _first_word(s):
    m = re.match(r'[a-z-]+', str(s or '').lower())
    return m[0] if m else ''


# ≤0.43 rows used free words: `feature/gap`, `tech-debt`, lowercase areas such as `auth/guide`.
_OLD_TYPES = {'feature': 'enhancement', 'gap': 'enhancement', 'improvement': 'enhancement', 'ux': 'enhancement', 'tech-debt': 'debt', 'chore': 'debt', 'risk': 'risk'}


def _old_type(s):
    w = _first_word(s)
    return w if w in ISSUE_TYPES else _OLD_TYPES.get(w, 'bug')


def _old_area(s):
    a = re.sub(r'[^A-Z0-9]+', '-', str(s or '').strip().upper()).strip('-')[:24]
    return a if AREA_RE.match(a) else None


def _some(o):
    return {k: v for k, v in o.items() if v is not None}


def _old_item(it, notes):
    """One items/<slug>.json → a story, plus its old ticket statuses and whether it was done."""
    s = {'v': 2, 'key': it['key'], 'title': _cut(it.get('title'), LIMITS['titleWords']) or it['key'], 'status': 'todo', 'step': str(it['step'])[:40] if it.get('step') else None,
         'next': _cut(it['next'], LIMITS['next']) if it.get('next') else None, 'round': it['round'] if is_int(it.get('round')) else 0, 'gates': [], 'verdicts': {}, 'findings': [],
         'questions': arr(it.get('questions')), 'decisions': arr(it.get('decisions')), 'notes': arr(it.get('notes'))[:LIMITS['notes']], 'tickets': [], 'issues': []}
    if is_str(it.get('area')) and AREA_RE.match(it['area']):
        s['area'] = it['area']
    for gate, v in (it.get('verdicts') or {}).items():
        m = re.search(r'(PASS|FAIL)[^0-9]*(?:r([0-9]+))?', str(v), re.I)
        if gate in GATES and m:
            s['verdicts'][gate] = {'v': m[1].upper(), 'round': int(m[2]) if m[2] else s['round']}
            s['gates'].append(gate)
    s['gates'] = s['gates'] or ['code-reviewer']
    for f in arr(it.get('findings')):
        x = {'id': f.get('id'), 'title': _cut(f.get('title'), LIMITS['titleWords']), 'by': f.get('by'), 'severity': f.get('severity'), 'blocking': bool(f.get('blocking')),
             'status': 'fixed' if f.get('status') == 'verified' else f.get('status'), 'test': f.get('test'), 'owner': f.get('owner') if story_key_of(f.get('owner')) == s['key'] else None}
        s['findings'].append(_some({**x, **{k: f.get(k) for k in ('detail', 'challenge', 'reopened', 'file')}}))
    return _some(s)


def _old_ticket(r, done, live):
    summary, owner = r.get('summary'), (r.get('owner') or '').lower()
    tk = {'id': r['ticket'], 'title': _cut(summary, LIMITS['titleWords']) or r['ticket'], 'owner': owner if owner in BUILDERS else 'developer',
          'status': 'done' if done else live.get(r['ticket']) or 'todo', 'files': _items(r.get('files'))}
    rest = ' '.join(str(summary or '').split()[LIMITS['titleWords']:])
    if rest:
        tk['desc'] = _cut(rest, LIMITS['desc'])
    _set_or_drop(tk, 'depends', [x for x in _items(r.get('depends on')) if story_key_of(x)])
    _set_or_drop(tk, 'acs', [x for x in _items(r.get('acs')) if re.search(r'-AC[0-9]+\Z', x)])
    if re.match(r'S[0-9]+\Z', r.get('sprint') or ''):
        tk['sprint'] = r['sprint']
    return tk


def _old_issue(r, slug_to_key):
    st, sev, pri, src = _first_word(r.get('status')), _first_word(r.get('severity')), (r.get('priority') or '').strip(), (r.get('source') or '').strip()
    i = {'id': r['id'], 'title': _cut(r.get('title'), LIMITS['titleWords']) or r['id'], 'type': _old_type(r.get('type')), 'status': st if st in ISSUE_STATUSES else 'open',
         'severity': sev if sev in SEVERITIES else None, 'priority': pri if pri in PRIORITIES else None, 'area': _old_area(r.get('area')), 'source': _cut(src, 8) if src not in ('', '–', '-') else None}
    esc = re.search(r'escaped\s+([a-z0-9][a-z0-9-]*)', src)
    if esc:
        i['escaped'] = slug_to_key.get(esc[1]) or derive_key(esc[1])
    return _some(i)


def migrate_team(team, write=False, now=None):
    notes, stories, slug_to_key, live, done = [], {}, {}, {}, {}
    read = lambda f: read_text(join(team, f)) if exists(join(team, f)) else ''
    for it in filter(None, (read_json(join(team, 'items', f)) for f in _files_in(join(team, 'items'), '.json'))):
        key = it.get('key')
        if not is_str(key) or not KEY_RE.match(key):
            notes.append(f"{it.get('slug')}: no valid key, skipped")
            continue
        slug_to_key[it.get('slug')] = key
        stories[key] = _old_item(it, notes)
        live[key], done[key] = {t.get('id'): t.get('status') for t in arr(it.get('tickets'))}, it.get('status') == 'done'
    tasks = read('TASKS.md')
    sprint = None
    cm = re.search(r'^Current:\s*\*\*S(\d+)\*\*\s*·\s*(\d{4}-\d\d-\d\d)\s*→\s*(\d{4}-\d\d-\d\d)(?:\s*·\s*goal:\s*([^·\n]*))?', tasks, re.M)
    if cm:
        sprint = _some({'id': f'S{cm[1]}', 'start': cm[2], 'end': cm[3], 'goal': _cut(cm[4], 20) or None})
    closed = re.split(r'^##\s+Closed items\b.*$', tasks, maxsplit=1, flags=re.M)
    closed_keys = set(re.findall(r'\b([A-Z][A-Z0-9]{1,5})\b', re.split(r'^##\s', closed[1], maxsplit=1, flags=re.M)[0], re.A)) if len(closed) > 1 else set()
    risks = []
    for t in _tables(tasks):
        if re.match(r'risks\b', t['h2'], re.I):
            risks += [r for r in t['rows'] if _first_word(r.get('status')) in ('open', 'watching')]
            continue
        m = re.search(r'·\s*([A-Z][A-Z0-9]{1,5})\b', t['h2'], re.A)
        if 'ticket' not in t['head'] or not m or (m[1] in closed_keys and m[1] not in stories):
            continue
        key = m[1]
        if key not in stories:
            title = re.split(r'\s+—\s+', t['h2'])
            stories[key] = {'v': 2, 'key': key, 'title': _cut(title[1] if len(title) > 1 else '', LIMITS['titleWords']) or key, 'status': 'todo', 'round': 0, 'gates': ['code-reviewer'], 'tickets': [], 'issues': []}
        stories[key]['tickets'] += [_old_ticket(r, done.get(key), live.get(key, {})) for r in t['rows'] if story_key_of(r.get('ticket')) == key]
    # An item with no TASKS.md section still needs a ticket: one, from its title.
    for key, s in stories.items():
        if not s['tickets']:
            st = 'done' if done.get(key) else 'doing' if s.get('findings') or s.get('step') else 'todo'
            s['tickets'].append({'id': f'{key}-T1', 'title': s['title'], 'owner': 'developer', 'status': st, 'files': []})
    backlog = empty_backlog()
    backlog['sprint']['current'] = sprint
    iss, max_id, archived = read('ISSUES.md'), 0, []
    nm = re.search(r'^Next ID:\s*I([0-9]+)', iss, re.M)
    for r in (r for t in _tables(iss) if 'status' in t['head'] and 'id' in t['head'] for r in t['rows']):
        if not ISSUE_ID_RE.match(r['id']):
            continue
        max_id = max(max_id, _num(r['id']))
        i = _old_issue(r, slug_to_key)
        key = slug_to_key.get((r.get('item') or '').strip())
        if i['status'] in ISSUE_CLOSED:
            archived.append(i)
        elif key and not done.get(key):
            # In progress belongs to a running ticket: kept in its open story (tied to its one doing or open ticket, else reopened so
            # no ticket's close leaves it in progress), reopened in the backlog.
            left = [t for t in stories[key]['tickets'] if t['status'] != 'done']
            doing = [t for t in left if t['status'] == 'doing']
            t = doing[0] if len(doing) == 1 else left[0] if len(left) == 1 else None
            if i['status'] == 'in-progress':
                i.update({'ticket': t['id']} if t else {'status': 'open'})
            stories[key]['issues'].append(i)
        else:
            backlog['issues'].append({**i, 'status': 'open'} if i['status'] == 'in-progress' else i)
    for r in risks:
        max_id += 1
        risk = r.get('risk')
        title = risk if risk and not re.match(r'R[0-9]+\Z', risk) else (r.get('description') or r.get('title') or risk)
        backlog['issues'].append({'id': f'I{max_id}', 'title': _cut(title, LIMITS['titleWords']) or f'Risk {risk}', 'type': 'risk', 'status': 'open', 'source': _cut(f"risk {risk or ''} TASKS.md", 8)})
    backlog['nextIssue'] = max(int(nm[1]) if nm else 1, max_id + 1)
    for s in stories.values():
        s['status'] = story_status(s)
        _compact_story(s, now)
        errs = validate_story(s)
        if errs:
            notes.append(f"{s['key']}: {'; '.join(errs[:3])}{f' (+{len(errs) - 3})' if len(errs) > 3 else ''} — fix it by hand after --write")
    if write:
        for s in stories.values():
            write_json(story_path(team, s['key']), s)
        write_backlog(team, backlog)
        old = join(team, 'archive', 'v1')
        os.makedirs(old, exist_ok=True)
        for f in ('items', 'reports', 'STATE.md', 'TASKS.md', 'ISSUES.md'):
            if exists(join(team, f)):
                os.rename(join(team, f), join(old, f))
        if archived:
            append_text(join(team, 'archive', 'migrated.jsonl'), ''.join(dumps(i) + '\n' for i in archived))
        render_team(team)
    return {'stories': [{'key': s['key'], 'status': s['status'], 'tickets': len(s['tickets']), 'issues': len(s['issues'])} for s in stories.values()],
            'backlog': {'issues': len(backlog['issues']), 'nextIssue': backlog['nextIssue'], 'sprint': get(backlog, 'sprint', 'current', 'id')}, 'archived': len(archived), 'notes': notes}


# ---- the command line ----
USAGE = ('usage: team_state.py render | check | report [--json] | drift [--json] | from-issue <I<n>…> | accept <KEY> <gate> | accept <KEY> qa --trivial "<reason>" | drop <KEY> <not-a-bug|wontfix|duplicate|verified> | close-sprint [--delete] '
         '| merge-backlog | migrate [--write] [<.team>] | docs [<.team>] | settle <KEY> [<.team>] | triggers [--diff] [<file...>]')


def _check_lines(team):
    b, lines = read_board(team), []
    for x in b['stories']:
        s, f = x['data'], x['file']
        if not s:
            lines.append(f'{f}: not valid JSON')
            continue
        lines += [f'{f}: {m}' for m in validate_story(s, f)] + [f"{f}: {p['ticket']} {p['rule']}: {p['detail']}" for p in plan_problems(s, spec_text(team, s.get('key')))]
    if b['backlog']:
        lines += [f'backlog.json: {m}' for m in validate_backlog(b['backlog'])]
    return lines + [f'team.json: {m}' for m in validate_config(read_config(team))]


def _report_text(r):
    sp = f"Sprint {r['sprint']['id']}: {r['sprint']['done']}/{r['sprint']['total']} tickets done" if r['sprint'] else 'No sprint open'
    head = f"{sp} · done {len(r['done'])} · doing {' '.join(r['doing']) or '–'} · blocked {' '.join(r['blocked']) or '–'} · todo {len(r['todo'])}"
    return '\n'.join([head, *r['unclosed'], f"signals: {' · '.join(r['signals']) or 'none'}"])


def _run(cmd, rest):
    """One command → (what to print, exit code)."""
    pos, as_json = [x for x in rest if not x.startswith('--')], '--json' in rest
    arg = lambda i, d='.team': pos[i] if len(pos) > i else d
    if cmd == 'render':
        render_team(arg(0))
        return None, 0
    if cmd == 'check':
        lines = _check_lines(arg(0))
        return '\n'.join(lines) or 'board ok', 1 if lines else 0
    if cmd == 'report':
        r = report(arg(0))
        return pretty(r) if as_json else _report_text(r), 0
    if cmd == 'drift':
        ps = drift_team(arg(0))
        return pretty(ps) if as_json else '\n'.join(f"{p['file']} {p['kind']} — {p['text']}" for p in ps) or 'board in sync', 1 if ps else 0
    if cmd == 'from-issue':
        ids = [x for x in pos if re.match(r'I[0-9]+\Z', x)]
        dirs = [x for x in pos if x not in ids]
        if not ids or len(dirs) > 1:
            raise ValueError('usage: from-issue <I<n>…> [.team]')
        s = from_issue(dirs[0] if dirs else '.team', ids)
        return f"stories/{s['key']}.json: {s['tickets'][0]['id']} todo{' (' + ' '.join(x['id'] for x in s['issues']) + ')' if len(ids) > 1 else ''}", 0
    if cmd == 'accept' and '--trivial' in rest:
        i = rest.index('--trivial')
        reason = rest[i + 1] if len(rest) > i + 1 and not rest[i + 1].startswith('--') else ''
        pos = [x for x in [*rest[:i], *rest[i + 2:]] if not x.startswith('--')]
        if not KEY_RE.match(arg(0, '')) or arg(1, '') != 'qa' or len(pos) > 3:
            raise ValueError('usage: accept <KEY> qa --trivial "<reason>" [.team]  (qa only)')
        return '\n'.join(accept_trivial(arg(2), pos[0], reason)), 0
    if cmd == 'accept':
        if not KEY_RE.match(arg(0, '')) or arg(1, '') not in GATES:
            raise ValueError(f"usage: accept <KEY> <{'|'.join(GATES)}>")
        return '\n'.join(accept_gate(arg(2), pos[0], pos[1])) or 'no change', 0
    if cmd == 'drop':
        if not KEY_RE.match(arg(0, '')):
            raise ValueError(f"usage: drop <KEY> <{'|'.join(DROP_AS)}>")
        return '\n'.join(drop_story(arg(2), pos[0], arg(1, None))), 0
    if cmd == 'close-sprint':
        return dumps(close_sprint(arg(0), remove='--delete' in rest)), 0
    if cmd == 'merge-backlog':
        left = resolve_backlog(arg(0))
        return f"still in conflict: {' '.join(left)}" if left else 'no conflict left: run the checks, then commit', 1 if left else 0
    if cmd == 'migrate':
        return pretty({'wrote': '--write' in rest, **migrate_team(arg(0), write='--write' in rest)}), 0
    if cmd == 'triggers':
        ti = rest.index('--team') if '--team' in rest else -1
        tdir = rest[ti + 1] if 0 <= ti < len(rest) - 1 else '.team'
        d = changed_files(os.getcwd()) if '--diff' in rest else {'files': [f for f in pos if f != tdir], 'added': None}
        r = triggers_from(d['files'], read_config(tdir), d['added'])
        why = '\n'.join(f'  {a} ← {f}' for a, f in r['why'].items())
        return pretty(r) if as_json else f"gates: {' '.join(r['gates'])}\nconsider: {' '.join(r['suggest']) or '–'}\n{why}", 0
    if cmd == 'settle':
        return '\n'.join(settle_spec(arg(1), arg(0, ''))), 0
    if cmd == 'docs':
        ps = docs_drift(arg(0))
        return '\n'.join(f"{p['file']} — {p['text']}" for p in ps) or 'documents ok', 1 if ps else 0
    print(USAGE, file=sys.stderr)
    return None, 2


def utf8_stdio():
    """Windows consoles default to a code page that has no `→`."""
    for s in (sys.stdout, sys.stderr):
        if hasattr(s, 'reconfigure'):
            s.reconfigure(encoding='utf-8', errors='replace', newline='\n')


def main(argv):
    utf8_stdio()
    try:
        text, code = _run(argv[0] if argv else '', argv[1:])
    except Exception as x:
        print(str(x) or type(x).__name__, file=sys.stderr)
        return 1
    if text is not None:
        print(text)
    return code


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
