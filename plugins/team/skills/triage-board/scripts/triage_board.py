#!/usr/bin/env python3
"""The triage board: groups the ranked issues of .team/backlog.json into batches that can run in parallel, keeps each
batch's run state, and renders the report (HTML page + markdown summary). No model writes HTML or a table.

  .team/triage/board.json  batches and their run state (local, git-ignored); issue data stays in the backlog / stories
  .team/triage/index.html  the page, rendered from assets/board.html after every command that changes the board

Usage: python3 triage_board.py <cmd> [args] [--team <.team>]
  plan [--max 6] [--lang vi|en] [--project <name>] [--base <branch>]   (re)group the open issues; running batches are kept
  summary | render                         the markdown report | the page
  name <B> <words…> | move <I…> <B|new> | priority <I> <P> | close <I> <wontfix|not-a-bug|duplicate|verified>
  run <B…|all>                             the brief of one session per batch (blocked ones are queued)
  running <B> --session <id> [--branch <b>]
  collect <B> [--branch <b>] [--note "I5=<words>"]…   read each issue's result from the stories on the batch's branch
  progress <B> [--branch <b>]              the same while it runs: which issues passed, which one is worked on
  merged <B> [--squashed]                  the branch is in the base: sync the backlog, unblock the next batches
  reset <B> [--discard]                    forget a run that is dead; --discard: its work is thrown away, its issues reopen
  archive [<B…>]                          batches that are over leave the board (none named: all of them); their IDs are not reused
  apply "<line>"…                          several of the lines above, edits first, as the page sends them
  pull <main .team>                        in a batch's worktree: give it the triaged backlog
"""
import json
import os
import re
import sys
import unicodedata
from os.path import abspath, basename, dirname, exists, join, realpath

SELF = abspath(__file__)
sys.path.insert(0, join(dirname(dirname(dirname(dirname(SELF)))), 'tools'))
from team_state import (DROP_AS, ISSUE_CLOSED, PRIORITIES, SEVERITIES, all_issues, arr, drop_issue, dumps, get, iso, lf, pick, pretty, read_board, read_text, render_team, run_git, stem,  # noqa: E402
                        story_status, today, uniq, utf8_stdio, validate_backlog, with_lock, write_aside, write_backlog, write_story, write_text)

TEMPLATE = join(dirname(SELF), '..', 'assets', 'board.html')
MAX_BATCH = 6
ACTIVE = ['running', 'review', 'failed']


def fail(message):
    raise ValueError(message)


def is_active(b):
    return get(b, 'run', 'state') in ACTIVE


def is_closed(i):
    return get(i, 'status') in ISSUE_CLOSED


def retryable(run):
    """Something of the batch did not pass: it may run again, in its own session."""
    state = get(run, 'state')
    return state == 'failed' or (state == 'review' and any(not r.get('ok') for r in (run.get('results') or {}).values()))


def num(iid):
    return int(re.sub(r'[^0-9]', '', str(iid)) or 0)


def rank(i):
    at = lambda order, v: order.index(v) if v in order else 9
    return at(PRIORITIES, i.get('priority')), at(SEVERITIES, i.get('severity')), num(i.get('id'))


# ---- files ----
def _board_path(team):
    return join(team, 'triage', 'board.json')


def page_path(team):
    return join(team, 'triage', 'index.html')


def load_triage(team):
    return json.loads(read_text(_board_path(team))) if exists(_board_path(team)) else None


def need(team):
    return load_triage(team) or fail('no .team/triage/board.json: run `plan` first')


def save(team, t):
    t['updated'] = iso()
    os.makedirs(join(team, 'triage'), exist_ok=True)
    write_text(join(team, 'triage', '.gitignore'), '*\n')
    write_aside(_board_path(team), pretty(t) + '\n')  # the control center reads it at any time
    write_text(page_path(team), render_page(team, t))


def git(team, *args):
    """git's output in the project, or None when it fails."""
    try:
        return run_git(args, dirname(abspath(team)), 10).strip()
    except Exception:
        return None


def _lines(text):
    return [x for x in (text or '').split('\n') if x]


def issues_of(team):
    """Every issue of the project by ID; `story` = the story that holds it."""
    found = all_issues(read_board(team))
    return {i['id']: i for i in [*[i for i in found if not i['story']], *[i for i in found if i['story']]]}


# ---- grouping ----
def _clean_path(f):
    return re.sub(r'/\Z', '', re.sub(r':[0-9]+(-[0-9]+)?\Z', '', re.sub(r'^\./', '', str(f).strip()))).lower()


def _overlap(a, b):
    return a == b or a.startswith(f'{b}/') or b.startswith(f'{a}/')


def share_file(x, y):
    """One story is never split either: two branches would write its file."""
    if x.get('story') and x.get('story') == y.get('story'):
        return True
    return any(_overlap(_clean_path(p), _clean_path(q)) for p in arr(x.get('files')) for q in arr(y.get('files')))


def _pack(units, key, limit):
    out = []
    for u in units:
        b = next((x for x in out if key(x) == key(u) and len(x) + len(u) <= limit), None)
        if b is None:
            out.append(list(u))
        else:
            b.extend(u)
    return out


def _ring(batches):
    """The numbers of batches that wait on each other, or [] when none do."""
    of = {i['id']: n for n, b in enumerate(batches) for i in b}
    nxt = [{of[d] for i in b for d in arr(i.get('depends')) if d in of and of[d] != n} for n, b in enumerate(batches)]

    def reach(start):
        seen, todo = set(), [start]
        while todo:
            for x in nxt[todo.pop()] - seen:
                seen.add(x)
                todo.append(x)
        return seen
    far = [reach(n) for n in range(len(batches))]
    a = next((n for n, r in enumerate(far) if n in r), None)
    return [] if a is None else [n for n in range(len(batches)) if n == a or (n in far[a] and a in far[n])]


def group(issues, limit=MAX_BATCH):
    """Issues that touch the same file are never split; then units are packed by area, small leftovers together, and batches
    that wait on each other are merged. Returns lists of issues, each in the order to work on them."""
    units = []
    for i in sorted(issues, key=rank):
        hit = [n for n, u in enumerate(units) if any(share_file(x, i) for x in u)]
        merged = sorted([*[x for n in hit for x in units[n]], i], key=rank)
        units = [*[u for n, u in enumerate(units) if n not in hit], merged]
    units.sort(key=lambda u: rank(u[0]))
    by_area = _pack(units, lambda u: u[0].get('area') or '', limit)
    batches = [*[b for b in by_area if len(b) > 2], *_pack([b for b in by_area if len(b) <= 2], lambda u: '', limit)]
    ring = _ring(batches)
    while ring:
        batches = [*[b for n, b in enumerate(batches) if n not in ring], [i for n in ring for i in batches[n]]]
        ring = _ring(batches)
    return sorted(map(in_order, batches), key=lambda b: min(map(rank, b)))


def in_order(items):
    """Dependencies first, then rank."""
    left, out = sorted(items, key=rank), []
    while left:
        waits = lambda i: any(x['id'] in arr(i.get('depends')) and x['id'] != i['id'] for x in left)
        out.append(left.pop(next((n for n, i in enumerate(left) if not waits(i)), 0)))
    return out


def story_groups(items):
    """Issues of a batch that one story can hold: the same command (fix or feature) and the same file, not just the same folder.
    An issue joins an earlier group only when all it waits for is in that group or before it."""
    out, at = [], {}
    for i in in_order(items):
        files, start = [_clean_path(f) for f in arr(i.get('files'))], max([0, *[at.get(d, 0) for d in arr(i.get('depends'))]])

        def fits(k, g):
            first = g[0]
            return (k >= start and not first.get('story') and first.get('type') != 'check' and len(g) < MAX_BATCH and (first.get('type') == 'bug') == (i.get('type') == 'bug')
                    and any(_clean_path(f) in files for x in g for f in arr(x.get('files'))))
        if i.get('story'):
            n = next((k for k, g in enumerate(out) if g[0].get('story') == i['story']), None)
        else:
            n = None if i.get('type') == 'check' else next((k for k, g in enumerate(out) if fits(k, g)), None)
        if n is None:
            out.append([])
            n = len(out) - 1
        out[n].append(i)
        at[i['id']] = n
    return out


def _plannable(i):
    return i.get('status') in ('new', 'open') and i.get('type') != 'risk' and not i.get('story')


def _last_id(t):
    return max([0, *[num(b['id']) for b in [*arr(get(t, 'batches')), *arr(get(t, 'archive'))]]])


def plan(team, limit=MAX_BATCH, lang=None, project=None, base=None):
    board = read_board(team)
    if not board['backlog']:
        fail('no .team/backlog.json')
    errs = validate_backlog(board['backlog'])
    if errs:
        fail('backlog.json is invalid, fix it first:\n- ' + '\n- '.join(errs[:10]))
    everything, old = issues_of(team), load_triage(team) or {}
    kept = [b for b in arr(old.get('batches')) if is_active(b)]
    taken = {i for b in kept for i in b['issues']}
    # Left unfinished by a merged batch: in a story already, still to be run.
    resume = [i for i in arr(old.get('resume')) if i in everything and not is_closed(everything[i])]
    left = [i for i in everything.values() if (_plannable(i) or i['id'] in resume) and i['id'] not in taken]
    notes = [f"{i['id']} depends on {d}, which is not on the board (counted as done)" for i in left for d in arr(i.get('depends')) if d not in everything]
    n = _last_id(old) if kept or old.get('archive') else 0
    fresh = []
    for k, items in enumerate(group(left, limit), n + 1):
        areas = uniq(i['area'] for i in items if i.get('area'))
        fresh.append({'id': f'B{k}', 'name': ' + '.join(areas[:3]) or 'GENERAL', 'issues': [i['id'] for i in items]})
    # The user's queued runs carry over; a group that now holds an issue they did not ask for is asked again.
    asked = {i for b in arr(old.get('batches')) if get(b, 'run', 'state') == 'queued' for i in b['issues']}
    for b in fresh:
        mine = [i for i in b['issues'] if i in asked]
        if mine and len(mine) == len(b['issues']):
            b['run'] = {'state': 'queued'}
        elif mine:
            notes.append(f"{b['id']} mixes queued issues with others, so it is not queued any more: ask the user to run it again")
    t = {'v': 1, 'project': project or old.get('project') or basename(dirname(abspath(team))), 'lang': lang or old.get('lang') or 'en', 'base': base or git(team, 'branch', '--show-current') or old.get('base') or None,
         **{k: old[k] for k in ('page', 'archive') if old.get(k)}, **({'resume': resume} if resume else {}), 'planned': iso(), 'batches': [*kept, *fresh]}
    t['titles'] = {i: get(everything, i, 'title') or get(old, 'titles', i) or i for b in t['batches'] for i in b['issues']}
    save(team, t)
    return {'t': t, 'notes': notes}


# ---- what the board shows ----
_ROW_KEYS = ('id', 'title', 'desc', 'accept', 'needs', 'type', 'severity', 'priority', 'area', 'source', 'status', 'story')


def _row(i, b, closed):
    r = get(b, 'results', i['id']) or {}
    if not b:
        st = 'done' if is_closed(i) else 'out'
    elif i.get('status') in DROP_AS:
        st = 'done'  # closed without a fix: nothing of it waits for a merge
    elif b['state'] in ACTIVE:
        st = 'review' if r.get('ok') else 'running' if b['state'] == 'running' else 'failed'
    else:
        st = 'done' if closed(i['id']) else 'blocked' if b['state'] == 'blocked' else 'ready'
    return {**pick(i, _ROW_KEYS), 'files': arr(i.get('files')), 'depends': arr(i.get('depends')), 'batch': b['id'] if b else None, 'state': st, **pick(r, ('note', 'live', 'commits'))}


def view(team, t=None):
    t = t or need(team)
    everything = issues_of(team)
    batch_of = {i: b for b in t['batches'] for i in b['issues']}
    closed = lambda i: i not in everything or is_closed(everything[i])
    # Fixed on a branch is not fixed for the others: a dependency counts once its batch is merged.
    met = lambda i: closed(i) and not is_active(batch_of.get(i))
    # A batch that started before this one and is not merged holds its files.
    busy = [i for b in t['batches'] if is_active(b) for i in b['issues'] if i in everything]
    batches = {}
    for b in t['batches']:
        run, st = b.get('run') or {}, get(b, 'run', 'state')
        left = [i for i in b['issues'] if not closed(i)]
        waits = [{'id': d, 'batch': get(batch_of.get(d), 'id')} for d in uniq(d for i in left for d in arr(everything[i].get('depends')) if d not in b['issues'] and not met(d))]
        if st not in ACTIVE:
            for i in busy:
                if all(w['id'] != i for w in waits) and any(share_file(everything[x], everything[i]) for x in left):
                    waits.append({'id': i, 'batch': batch_of[i]['id'], 'file': True})
        state = st if st in ACTIVE else 'done' if not left or st == 'merged' else 'blocked' if waits else 'ready'
        batches[b['id']] = {'id': b['id'], 'name': b['name'], 'issues': b['issues'], 'waits': waits, 'queued': st == 'queued', **pick(run, ('session', 'branch', 'started', 'ended', 'results', 'stat')),
                            'retry': retryable(run), 'state': state}
    put = {i for b in arr(t.get('archive')) for i in b['issues']}  # archived: off the board once closed
    gone = lambda i: {'id': i, 'title': get(t, 'titles', i) or i, 'status': 'fixed'}
    issues = [_row(everything.get(i) or gone(i), batches[b['id']], closed) for b in t['batches'] for i in b['issues']]
    issues += [_row(i, None, closed) for i in sorted(everything.values(), key=rank) if i['id'] not in batch_of and not (i['id'] in put and is_closed(i))]
    return {'project': t.get('project'), 'lang': t.get('lang'), 'base': t.get('base'), 'updated': t.get('updated'), 'batches': [{k: v for k, v in b.items() if k != 'results'} for b in batches.values()], 'issues': issues}


def render_page(team, t=None):
    v = view(team, t)
    data = dumps(v).replace('<', '\\u003c').replace('\u2028', '\\u2028').replace('\u2029', '\\u2029')
    title = re.sub(r'[&<>"]', lambda m: f'&#{ord(m[0])};', f"{v['project']} triage")
    return lf(read_text(TEMPLATE)).replace('__LANG__', 'vi' if v['lang'] == 'vi' else 'en').replace('__TITLE__', title).replace('"__DATA__"', data, 1)


TXT = {
    'vi': {'open': 'issue đang mở', 'batches': 'batch', 'ready': 'Chạy được ngay', 'blocked': 'Bị chặn', 'running': 'Đang chạy', 'review': 'Chờ merge', 'failed': 'Có lỗi', 'done': 'Xong', 'file': 'chung file', 'res': 'Kết quả', 'passed': 'đạt', 'bad': 'chưa đạt', 'head': '| Batch | Trạng thái | Kết quả | Issue | Chờ |', 'out': 'Ngoài batch', 'queued': 'đã xếp hàng', 'more': 'khác', 'none': 'nhánh không có kết quả'},
    'en': {'open': 'open issues', 'batches': 'batches', 'ready': 'Ready', 'blocked': 'Blocked', 'running': 'Running', 'review': 'To merge', 'failed': 'Failed', 'done': 'Done', 'file': 'same file', 'res': 'Results', 'passed': 'passed', 'bad': 'not passed', 'head': '| Batch | State | Result | Issues | Waits for |', 'out': 'Not in a batch', 'queued': 'queued', 'more': 'more', 'none': 'no result on the branch'},
}


def _txt(lang):
    return TXT.get(lang) or TXT['en']


def summary(team, t=None):
    v = view(team, t)
    x = _txt(v['lang'])
    left = [i for i in v['issues'] if not is_closed(i)]
    cell = lambda s: str('' if s is None else s).replace('|', '/')
    by = ' · '.join(f"{p} {len([i for i in left if i.get('priority') == p])}" for p in PRIORITIES)
    L = [f"**{v['project']}** · {len(left)} {x['open']} ({by}) · {len(v['batches'])} {x['batches']}", '']
    top = sorted((i for i in left if i.get('priority') in ('P1', 'P2')), key=rank)
    for i in top[:8]:
        L.append(f"- **{i['priority']}** {i['id']} ({cell(i.get('title'))}) · {i.get('severity') or '–'} · {i.get('area') or '–'}{' · ' + i['batch'] if i['batch'] else ''}")
    if len(top) > 8:
        L.append(f"- +{len(top) - 8} {x['more']}")

    def tally(b):
        if b['state'] in ('ready', 'blocked'):
            return '–'
        states = [i['state'] for i in v['issues'] if i['batch'] == b['id']]
        good, bad = len([s for s in states if s in ('review', 'done')]), states.count('failed')
        return f"{good}/{len(states)} {x['passed']}{f', {bad} ' + x['bad'] if bad else ''}"

    def wait(w):
        return f"{w['id']} ({w['batch']}{', ' + x['file'] if w.get('file') else ''})" if w['batch'] else w['id']
    L += ['', x['head'], '|---|---|---|---|---|']
    for b in v['batches']:
        L.append(f"| {b['id']} {cell(b['name'])} | {x[b['state']]}{' (' + x['queued'] + ')' if b['queued'] else ''} | {tally(b)} | {' '.join(b['issues'])} | {', '.join(map(wait, b['waits'])) or '–'} |")
    word = {'review': x['passed'], 'failed': x['bad']}
    told = [i for i in v['issues'] if i['state'] in word]
    if told:
        L += ['', f"{x['res']}:"]
        L += [f"- {i['id']} {word[i['state']]}{': ' + cell(i['note']) if i.get('note') else ''}{' (' + _hashes(i, ', ') + ')' if i.get('commits') else ''}" for i in told]
    out = [i for i in left if not i['batch']]
    if out:
        why = lambda i: f"story {i['story']}" if i.get('story') else 'risk' if i.get('type') == 'risk' else i['status']
        L += ['', f"{x['out']}: {', '.join(i['id'] + ' (' + why(i) + ')' for i in out)}"]
    return '\n'.join(L)


def _hashes(r, sep):
    return sep.join(c['h'] for c in r['commits'])


# ---- edits ----
def batch(t, bid):
    return next((b for b in t['batches'] if b['id'] == bid), None) or fail(f'{bid}: no such batch')


def _idle(b):
    return fail(f"{b['id']} is {b['run']['state']}: not changed") if is_active(b) else b


def edit_issue(team, iid, change):
    """`change(issue)` edits one issue of the backlog, which must stay valid."""
    def go():
        b = read_board(team)['backlog']
        i = next((x for x in arr(get(b, 'issues')) if x['id'] == iid), None) or fail(f'{iid} is not in backlog.json (an issue of a story is changed there)')
        change(i)
        errs = validate_backlog(b)
        if errs:
            fail('; '.join(errs))
        write_backlog(team, b)
        render_team(team)
    with_lock(team, go)


def close_as(status):
    """The edit that closes an issue without a fix."""
    return lambda i: i.update(status=status, closed=today())


def _prune(t):
    t['batches'] = [b for b in t['batches'] if b['issues']]
    return t


def _move(team, t, iid, to):
    src = next((b for b in t['batches'] if iid in b['issues']), None)
    if src:
        _idle(src)
    everything = issues_of(team)
    if iid not in everything or not _plannable(everything[iid]):
        fail(f'{iid} is not an open backlog issue')
    if to == 'new':
        dest = {'id': f'B{_last_id(t) + 1}', 'name': everything[iid].get('area') or 'GENERAL', 'issues': []}
        t['batches'].append(dest)
    else:
        dest = _idle(batch(t, to))
    if dest is src:
        return [f'{iid} is already in {to}']
    if src:
        src['issues'] = [x for x in src['issues'] if x != iid]
    dest['issues'] = [i['id'] for i in in_order([everything.get(x) or {'id': x} for x in [*dest['issues'], iid]])]
    if get(dest, 'run', 'state') == 'merged':
        del dest['run']
    t['titles'][iid] = everything[iid]['title']
    clash = [x for b in t['batches'] if b is not dest for x in b['issues'] if x in everything and share_file(everything[x], everything[iid])]
    warn = [f"warning: {iid} shares a file with {', '.join(clash)} in another batch: do not run them at the same time"] if clash else []
    return [f"{iid} → {dest['id']}", *warn]


def _archive(team, t, ids):
    """Batches that are over leave the board; their IDs are not used again."""
    v = view(team, t)
    left = {i['batch'] for i in v['issues'] if i['state'] != 'done'}
    over = [b['id'] for b in v['batches'] if b['state'] == 'done' and b['id'] not in left]
    for bid in ids:
        batch(t, bid)
        if bid not in over:
            fail(f'{bid} is not over: not archived')
    go = ids or over
    if not go:
        fail('no batch is over')
    t['archive'] = [*arr(t.get('archive')), *[{'id': b['id'], 'name': b['name'], 'issues': b['issues'], **pick(b.get('run') or {}, ('session', 'branch')), 'at': iso()} for b in t['batches'] if b['id'] in go]]
    t['batches'] = [b for b in t['batches'] if b['id'] not in go]
    return [f"archived {' '.join(go)}"]


# ---- running ----
def _slug(s):
    s = re.sub('[\u0300-\u036f]', '', unicodedata.normalize('NFD', str(s))).replace('đ', 'd').replace('Đ', 'd').lower()
    return re.sub(r'[^a-z0-9]+', '-', s).strip('-')[:24].rstrip('-')


def needs_of(team, b, ids=None):
    """What must be up before these issues can be worked on (an app running, a sign-in, a device), from triage."""
    everything = issues_of(team)
    found = [everything.get(i) for i in (b['issues'] if ids is None else ids)]
    return [i for i in found if i and i.get('needs') and not is_closed(i)]


def _ids(items, sep=' + '):
    return sep.join(i['id'] for i in items)


def brief(team, t, b):
    """What one session needs to run a batch on its own."""
    everything, main, run = issues_of(team), realpath(team), b.get('run') or {}
    # Passed on the branch = still open here until the merge: a retry leaves it out.
    ids = [i for i in b['issues'] if i in everything and not is_closed(everything[i]) and not get(run, 'results', i, 'ok')]
    # A retry: with a tracked .team/ only the batch's branch, or its worktree, has the stories it opened.
    begun = _branch_stories(team, t, b) if run.get('branch') else {}
    groups = story_groups([{**everything[i], 'story': get(begun.get(i), 'key') or everything[i].get('story')} for i in ids])
    sub = git(team, 'rev-parse', '--show-prefix')
    checks, needs = [i for g in groups for i in g if i.get('type') == 'check'], needs_of(team, b, ids)
    where = f", in `{sub.rstrip('/')}` of this worktree" if sub else ', in this worktree'
    order = ' · '.join(' + '.join(f"{i['id']} {i.get('type')} ({i.get('title')})" for i in g) for g in groups)
    lines = [
        f"/technical-team:run batch {b['id']} · {b['name']}: {', '.join(map(_ids, groups))}", '',
        f'First{where}: `python3 "{SELF}" pull "{main}"` (the triaged backlog; it may not be committed yet).',
        f'In this order: {order}. Details in `.team/backlog.json`.']
    if any(len(g) > 1 for g in groups):
        lines.append('Joined by `+` = they change the same file: one story, one ticket, one round of gates (`from-issue` with all of them).')
    held = [g for g in groups if g[0].get('story')]
    if held:
        at = ', '.join(f"{_ids(g)} → `.team/stories/{g[0]['story']}.json`" for g in held)
        lines.append(f'Already in a story, left unfinished by an earlier run: {at}. Resume that story from its `step` and `next`; no `from-issue`, no new story.')
    if needs:
        lines.append(f"Before any other work, look whether what they need is there ({'; '.join(x['id'] + ': ' + x['needs'] for x in needs)}). This worktree has no git-ignored files (`.env`, builds): an app that needs them runs from `{dirname(main)}`, "
                     'never copy a secret here. That folder has the code without your change: a check can use it, a fix cannot be proved there, so ask the user how to run this branch, or report that part as not run. '
                     'Something is missing → do the issues that do not need it, then ask the user once for all of it.')
    if checks:
        lines.append(f"{_ids(checks, ', ')}: a check, nothing to build → no story, no commit: brief qa in `QA mode: check` and report its result. `checked` closes it: only when all of its `accept` was exercised, whatever came out; "
                     'a defect it shows is a `NEW bug` line. The main point not reached → `failed — not run: <what, why>`. A smaller part not reached → `checked — <result>; not reached: <what>`, no new check.')
    if len(checks) < len(ids):
        lines.append('Open every other story with `team_state.py from-issue` before any other agent: only an issue in a story is closed by the gates.')
    lines += [
        "One story failing never stops the next. Commit on this branch after each story, the ID of every issue it fixes in the subject (the user's go on the batch covers it): its code, and its `.team/stories/<KEY>.json` when `.team/` is tracked; "
        'never `backlog.json`, `TASKS.md`, `ISSUES.md` or a `.team` link. A doc that describes what you changed and is now wrong belongs to the change. No push, no merge.',
        'End your turn only when there is nothing left to do but wait: each end wakes the session that started you. Where the agent tool can run in the foreground, use that, so the turn waits for the agents.',
        'A question for the user: ask it here, once; do not send it to the session that started you.',
        f"`pull` warns about the base branch → fix that before any work: `git switch -c <branch> {t.get('base')}` when this session has not committed here yet, else stop and say so. Commits of your own from an earlier run of this batch are expected: carry on.",
        f"Only when every story is through, end with a message that has the line `BATCH {b['id']} DONE <branch> <last commit>` on its own (a turn that ends earlier, e.g. waiting for an agent, never has that line). "
        'Then one line per issue, `I<n> fixed | checked (a check only) | failed — <the check you ran and its result, or the reason; ≤25 words>`. '
        'Then, only for a bug outside these issues that you saw happen and that hurts someone using the app today, `NEW bug <file:line> — <who gets what wrong; how you saw it>`; a security hole or data loss you could not try: the same line, saying so. '
        'Nothing else you noticed, no debt, no ideas, nothing only read in the code; none is the normal answer. Never write it in the backlog.']
    name = f"batch-{b['id'].lower()}"
    return {
        'batch': b['id'], **({'send_to': run['session']} if run.get('session') and retryable(run) else {}), 'title': f"{b['id']} · {b['name']}"[:59], 'name': name,
        'branch_name': f"{name}-{_slug(b['name'])}".rstrip('-'), 'source_branch': t.get('base'), 'use_worktree': True, 'prompt': '\n'.join(lines),
        'background': f"Batch {b['id']} of the {t.get('project')} triage. Other batches run in parallel in their own worktrees and touch other files; stay inside the files these issues need. The session that started you merges and updates the board.",
    }


def dirty_files(status):
    """Lines of `git status --porcelain` that are not the board's."""
    return [x for x in _lines(status) if not re.search(r'(^|[\s/"])\.team/', x)]


def _start(team, t, ids):
    v = view(team, t)
    known = {b['id']: b for b in v['batches']}
    wanted = [b for b in v['batches'] if b['state'] in ('ready', 'blocked')] if 'all' in ids else [known.get(i) or fail(f'{i}: no such batch') for i in ids]
    briefs, lines, everything = [], [], issues_of(team)
    for x in wanted:
        b = batch(t, x['id'])
        # Never run, yet an issue has a story no earlier run left: somebody works on it (`fix I<n>`), a second session would too.
        held = [] if x['state'] != 'ready' or get(b, 'run', 'session') else [i for i in map(everything.get, b['issues']) if i and i.get('story') and not is_closed(i) and i['id'] not in arr(t.get('resume'))]
        if held:
            lines.append(f"{b['id']} not started: {', '.join(i['id'] + ' (story ' + i['story'] + ')' for i in held)} already in work outside this batch. Finish it there and `plan` again, or `reset {b['id']}` to let the batch resume it")
        elif x['state'] == 'ready' or retryable(b.get('run')):
            briefs.append(brief(team, t, b))
            lines += [f"{b['id']} needs first ({i['id']}): {i['needs']}" for i in needs_of(team, b)]
        elif x['state'] == 'blocked':
            b['run'] = {'state': 'queued'}
            lines.append(f"{b['id']} queued: waits for {_ids(x['waits'], ', ')}")
        else:
            lines.append(f"{b['id']} is {x['state']}: not started")
    dirty = dirty_files(git(team, 'status', '--porcelain', '--untracked-files=no'))
    if briefs and dirty:
        lines.append(f"warning: {len(dirty)} uncommitted file(s) outside .team/ are not in the batches' worktrees")
    return [*lines, *([pretty(briefs)] if briefs else [])]


def _git_work(team, t, b, home):
    """What the batch did, from git: the commits that name an issue or write its story, and the size of the diff."""
    br, base = b['run'].get('branch'), t.get('base')
    log = git(team, 'log', '--reverse', '--no-merges', '--name-only', '--format=%x01%h%x02%s', f'{base}..{br}') if br and base else None
    if log is None:
        return {}, None
    by, commits = {}, [c for c in log.split('\x01') if c]
    for c in commits:
        head, *files = c.split('\n')
        h, s = head.split('\x02')
        for i in b['issues']:
            if re.search(rf'\b{i}\b', s, re.A) or any(f.endswith(f"stories/{get(home.get(i), 'key') or i}.json") for f in files):
                by.setdefault(i, []).append({'h': h, 's': s[:100]})
    rows = [x.split('\t') for x in _lines(git(team, 'diff', '--numstat', f'{base}...{br}'))]
    rows = [x for x in rows if len(x) > 2 and not re.search(r'(^|/)\.team/', x[2])]
    total = lambda k: sum(int(x[k]) for x in rows if x[k].isdigit())
    return by, {'commits': len(commits), 'files': len(rows), 'add': total(0), 'del': total(1)}


def _stories_on(team, t, b):
    """issue → the story that holds it on the batch's branch: a story the branch changed, or one named after an issue of the batch."""
    br, base, d, home = b['run'].get('branch'), t.get('base'), f'./{basename(abspath(team))}/stories', {}
    if not br:
        return home
    changed = [stem(f, '.json') for f in _lines(git(team, 'diff', '--name-only', '--diff-filter=d', f'{base}...{br}', '--', d) if base else '') if f.endswith('.json')]
    for key in uniq([*b['issues'], *changed]):
        try:
            s = json.loads(git(team, 'show', f'{br}:{d}/{key}.json') or 'null')
        except ValueError:
            continue
        home.update({i['id']: s for i in arr(get(s, 'issues')) if i['id'] in b['issues']})
    return home


def worktrees(cwd_git):
    """`git worktree list --porcelain` → [(path, branch or None)], the main one first."""
    out = []
    for w in (cwd_git or '').split('\n\n'):
        m = re.search(r'^branch refs/heads/(.+)$', w, re.M)
        if w.startswith('worktree '):
            out.append((w.split('\n')[0][9:], m[1] if m else None))
    return out


def worktree_team(team, branch):
    """The .team/ of the worktree where the batch's session works."""
    at = next((p for p, br in worktrees(git(team, 'worktree', 'list', '--porcelain')) if br and br == branch), None)
    return join(at, git(team, 'rev-parse', '--show-prefix') or '', basename(abspath(team))) if at else None


def _stories_by_issue(team):
    return {i['id']: s['data'] for s in read_board(team)['stories'] for i in arr(get(s['data'], 'issues'))}


def _branch_stories(team, t, b):
    """The same as `_stories_on`, with what the session has not committed yet."""
    own, home = worktree_team(team, b['run']['branch']), _stories_on(team, t, b)
    if own and exists(own):
        home.update({i: s for i, s in _stories_by_issue(own).items() if i in b['issues']})
    return home


def _read_results(team, t, b, notes, live):
    """Each issue's result. `live` = the batch still runs: what is committed counts as passed, the rest shows where it is."""
    # A check has no gate to close it: `checked: …`, all it asks for was looked at, does.
    for iid, x in issues_of(team).items():
        if not live and iid in b['issues'] and x.get('type') == 'check' and not x.get('story') and not is_closed(x) and re.match(r'checked\b', notes.get(iid) or '', re.I):
            edit_issue(team, iid, close_as('verified'))
    run, everything, home = b['run'], issues_of(team), _stories_on(team, t, b)
    by, stat = _git_work(team, t, b, home)
    own = worktree_team(team, run['branch']) if live and run.get('branch') else None
    working, out = _stories_by_issue(own) if own else {}, {}
    for i in b['issues']:
        s, here, now, was = home.get(i), everything.get(i), working.get(i), get(run, 'results', i) or {}
        dropped = get(here, 'status') in DROP_AS
        # Closed here without a fix: the branch does not know it.
        x = here if dropped else next((y for y in arr(get(s, 'issues')) if y['id'] == i), None) or here
        ok = bool(x) and is_closed(x)
        note = re.sub(r'^(checked|fixed|failed)\s*[:—–-]\s*', '', notes.get(i) or '', flags=re.I)
        if not note and ok:
            note = (was.get('ok') and was.get('note')) or (x['status'] if x['status'] in DROP_AS else '')
        elif not note and live:
            note = get(now, 'next')
        elif not note:
            note = f"story {s.get('status')}{': ' + s['next'] if s.get('next') else ''}" if s else _txt(t.get('lang'))['none']
        out[i] = {'ok': ok, **({'live': story_status(now) if now else 'todo'} if live and not ok else {}), **({'note': note[:300]} if note else {}), **({'commits': by[i]} if i in by else {})}
    run['results'] = out
    if stat:
        run['stat'] = stat
    return [f"{i} {'ok' if r['ok'] else r.get('live') or 'open'}{' — ' + r['note'] if r.get('note') else ''}{' (' + _hashes(r, ' ') + ')' if r.get('commits') else ''}" for i, r in out.items()]


def _collect(team, t, bid, branch, notes, live=False):
    b = batch(t, bid)
    if not is_active(b):
        fail(f'{bid} was not running')
    run = b['run']
    if live and run['state'] != 'running':
        fail(f"{bid} is {run['state']}: nothing is running")
    if branch:
        run['branch'] = branch
    lines = _read_results(team, t, b, notes, live)
    results = run['results']
    good = f"{len([r for r in results.values() if r['ok']])}/{len(b['issues'])} closed"
    if live:
        return [f'{bid} running: {good}', *lines]
    run.update(state='review' if any(r['ok'] for r in results.values()) else 'failed', ended=iso())
    if run.get('branch') and t.get('base'):
        n = get(run, 'stat', 'commits')
        lines.append(f"warning: branch {run['branch']} not found" if n is None else f"{n} commit(s) on {run['branch']}")
        home, board = _stories_on(team, t, b), issues_of(team)
        if n == 0 and any(results[i]['ok'] and get(board, i, 'status') not in DROP_AS for i in b['issues']):
            lines.append('warning: issues are closed but the branch has no commit')
        loose = [i for i in b['issues'] if results[i].get('commits') and not results[i]['ok'] and i not in home and not get(board, i, 'story')]
        if loose:
            lines.append(f"warning: {' '.join(loose)} has commits but is in no story, so no gate closed it: ask that session to run it as `from-issue` before you merge")
    return [f'{bid} done: nothing to merge' if _settle(team, b) else f"{bid} {run['state']}: {good}", *lines]


def _settle(team, b):
    """Only checks, no commit: there is nothing to merge, so the batch is over."""
    everything = issues_of(team)
    if get(b, 'run', 'state') in ('review', 'failed') and get(b, 'run', 'stat', 'commits') == 0 and all(i not in everything or everything[i].get('status') in DROP_AS for i in b['issues']):
        b['run']['state'] = 'merged'
        return True
    return False


def _sync(team):
    """An issue that now has its story (merged from a batch's branch) leaves the backlog."""
    def go():
        b = read_board(team)
        backlog = b['backlog']
        if not backlog:
            return []
        held = {i['id']: i for s in b['stories'] for i in arr(get(s['data'], 'issues'))}
        gone = [i['id'] for i in backlog['issues'] if i['id'] in held]
        # Closed by the user while its story was still on the branch: closed there too.
        for i in backlog['issues']:
            if i['id'] in held and not is_closed(held[i['id']]) and i.get('status') in DROP_AS:
                drop_issue(team, i['id'], i['status'])
        if gone:
            backlog['issues'] = [i for i in backlog['issues'] if i['id'] not in held]
            write_backlog(team, backlog)
        render_team(team)
        return gone
    return with_lock(team, go)


def _keep_begun(t, everything, ids):
    """Unfinished issues whose story was begun are not in the backlog any more: `plan` keeps them by this list."""
    t['resume'] = uniq([*arr(t.get('resume')), *[i for i in ids if get(everything, i, 'story') and not is_closed(everything[i])]])


def _is_ancestor(team, ref):
    return git(team, 'merge-base', '--is-ancestor', ref, 'HEAD') is not None


def _reopen(team, b):
    """The batch's issues go back to the backlog, open; a story left with none is deleted."""
    board, out = read_board(team), []
    backlog = board['backlog']
    for x in board['stories']:
        s = x['data']
        mine = [i for i in arr(get(s, 'issues')) if i['id'] in b['issues'] and i.get('status') not in DROP_AS]
        if not mine:
            continue
        ids = [i['id'] for i in mine]
        back = [{**{k: v for k, v in i.items() if k not in ('ticket', 'closed')}, 'status': 'open'} for i in mine]
        backlog['issues'] = [*[i for i in backlog['issues'] if i['id'] not in ids], *back]
        out += ids
        s['issues'] = [i for i in s['issues'] if i['id'] not in ids]
        if s['issues']:
            write_story(team, s)
        else:
            os.unlink(x['file'])
    write_backlog(team, backlog)
    render_team(team)
    return out


def _reset(team, t, bid, discard):
    """A shared (git-ignored) .team/ says `fixed` before the code is merged: only the run record knows it is not."""
    b, everything = batch(t, bid), issues_of(team)
    fixed = [i for i in b['issues'] if get(everything, i, 'status') == 'fixed']
    if not is_active(b) or (not fixed and not discard):
        b.pop('run', None)
        _keep_begun(t, everything, b['issues'])
        return [f'{bid} reset']
    branch = b['run'].get('branch')
    if branch and _is_ancestor(team, branch) and get(b, 'run', 'stat', 'commits'):
        fail(f'{branch} is merged here: use `merged {bid}`')
    if not discard:
        fail(f"{bid}: {' '.join(fixed)} fixed but not merged. Merge the branch (`merged {bid}`), or `reset {bid} --discard` to throw the work away and reopen them")
    back = with_lock(team, lambda: _reopen(team, b))
    del b['run']
    return [f"{bid} reset{'; open again: ' + ' '.join(back) if back else ''}"]


def _merged(team, t, bid, squashed):
    b = batch(t, bid)
    if get(b, 'run', 'state') not in ('review', 'failed'):
        fail(f'{bid} is not waiting for a merge (collect it first)')
    if not squashed:
        branch = b['run'].get('branch') or fail(f'{bid} has no branch recorded: collect {bid} --branch <name>')
        if not _is_ancestor(team, branch):
            fail(f'{branch} is not merged into the current branch (a squash merge: add --squashed)')
    before = [x['id'] for x in view(team, t)['batches'] if x['state'] == 'ready']
    gone = _sync(team)
    b['run']['state'] = 'merged'
    # What did not pass goes on in a batch of its own: this one is done, and an issue already in a story is not in the backlog any more.
    everything, rest = issues_of(team), {}
    left = [i for i in b['issues'] if i in everything and not is_closed(everything[i])]
    if left:
        rest = {'id': f'B{_last_id(t) + 1}', 'name': b['name'], 'issues': left}
        b['issues'] = [i for i in b['issues'] if i not in left]
        for i in left:
            (b['run'].get('results') or {}).pop(i, None)
        t['batches'].append(rest)
        _keep_begun(t, everything, left)
    out = [f"{bid} merged{'; off the backlog: ' + ' '.join(gone) if gone else ''}"]
    if rest:
        out.append(f"not passed: {' '.join(left)} → {rest['id']}, a new batch (`run {rest['id']}`)")
    nxt = [x['id'] + (' (queued by the user: run it now)' if x['queued'] else '') for x in view(team, t)['batches'] if x['state'] == 'ready' and x['id'] not in before and x['id'] != rest.get('id')]
    if nxt:
        out.append(f"now ready: {', '.join(nxt)}")
    return out


def _base_warning(main, own):
    """A session started from a card may get a worktree cut from another branch than the board's base."""
    base = get(load_triage(main), 'base')
    if not base:
        return []
    if git(own, 'merge-base', '--is-ancestor', base, 'HEAD') is None:
        return [f"warning: this worktree is not based on {base}, the board's base branch"]
    n = int(git(own, 'rev-list', '--count', f'{base}..HEAD') or 0)
    return [f'warning: {n} commit(s) here are not in {base}: fine on a retry, else the worktree was cut from another branch'] if n else []


def pull(main, own):
    if not exists(join(main, 'backlog.json')):
        fail(f'{main}: no backlog.json')
    warn = _base_warning(main, own)
    if not exists(own):
        os.symlink(realpath(main), own, target_is_directory=True)
        return [*warn, f'{own} → {main} (shared board: never commit the link)']
    if realpath(main) == realpath(own):
        return [*warn, 'this folder already uses that board']
    write_text(join(own, 'backlog.json'), read_text(join(main, 'backlog.json')))
    gone = _sync(own)
    return [*warn, f"backlog copied from {main}{' (already in a story here: ' + ' '.join(gone) + ')' if gone else ''}; leave it out of the commits"]


# ---- commands ----
EDITS = ['name', 'move', 'priority', 'close', 'reset']


def _parse(argv):
    """argv after the command → (words, options)."""
    pos, opt, todo = [], {'note': {}}, list(argv[1:])
    while todo:
        a = todo.pop(0)
        if a in ('--squashed', '--discard'):
            opt[a[2:]] = True
        elif a == '--note':
            m = re.match(r'(I[0-9]+)=([\s\S]*)\Z', todo.pop(0) if todo else '') or fail('--note I5=<words>')
            opt['note'][m[1]] = m[2]
        elif a.startswith('--'):
            opt[a[2:]] = todo.pop(0) if todo else fail(f'{a}: value missing')
        else:
            pos.append(a)
    return pos, opt


def _plan_cmd(team, opt):
    limit = opt.get('max') or str(MAX_BATCH)
    if not re.match(r'[1-9][0-9]*\Z', limit):
        fail('--max: a whole number from 1')
    if opt.get('lang') and opt['lang'] not in TXT:
        fail('--lang: vi or en')
    r = plan(team, int(limit), opt.get('lang'), opt.get('project'), opt.get('base'))
    return [*[f'warning: {n}' for n in r['notes']], summary(team, r['t']), '', f'page: {page_path(team)}']


def _apply(team, t, pos):
    lines, allowed = [x.split() for x in pos], [*EDITS, 'run']
    for x in lines:
        if not x or x[0] not in allowed:
            fail(f"apply: \"{' '.join(x)}\" is not {', '.join(allowed)}")
    runs = uniq(i for x in lines if x[0] == 'run' for i in x[1:])
    # `move … new` may create the batch that `run` names; otherwise an unknown one stops here, before any edit.
    if not any(x[0] == 'move' and x[-1] == 'new' for x in lines):
        for i in runs:
            if i != 'all':
                batch(t, i)
    # A batch the edits emptied goes away only after the last one: a later line may move an issue into it.
    out = [y for x in lines if x[0] != 'run' for y in execute(team, x, True)]
    now = _prune(need(team))
    save(team, now)
    has = lambda board, i: any(b['id'] == i for b in board['batches'])
    gone = [i for i in runs if has(t, i) and not has(now, i)]
    left = [i for i in runs if i not in gone]
    if gone:
        out.append(f"{' '.join(gone)} emptied by the moves: not started")
    return [*out, *execute(team, ['run', *left])] if left else out


def _move_cmd(team, t, pos):
    if len(pos) < 2:
        fail('move <I…> <B|new>')
    to, out = pos[-1], []
    for i in pos[:-1]:
        out += _move(team, t, i, to)
        if to == 'new':  # several issues to `new` share one new batch
            to = next(b['id'] for b in t['batches'] if i in b['issues'])
    return out


def _close_cmd(team, t, iid, as_):
    if as_ not in DROP_AS:
        fail(f"close <I> <{'|'.join(DROP_AS)}>")
    b = next((x for x in t['batches'] if iid in x['issues']), None)
    if get(b, 'run', 'state') == 'running':
        fail(f"{b['id']} is running: not changed")
    edit_issue(team, iid, close_as(as_))
    was = get(b, 'run', 'results', iid)
    if was:
        b['run']['results'][iid] = {'ok': True, 'note': (as_ == 'verified' and was.get('note')) or as_}  # what was checked stays readable
    if b:
        _settle(team, b)
    return [f'{iid} {as_}']


def _running_cmd(t, bid, opt):
    b = batch(t, bid)
    was = b.get('run') or {}
    if is_active(b) and not retryable(was):
        fail(f"{b['id']} is already {was['state']}")
    branch = opt.get('branch') or was.get('branch')
    b['run'] = {'state': 'running', 'session': opt.get('session') or fail('--session <id>'), **({'branch': branch} if branch else {}), 'started': iso(),
                # a retry keeps what already passed
                **({'results': {i: r for i, r in was['results'].items() if r['ok']}} if was.get('results') else {})}
    return [f"{b['id']} running in {opt['session']}"]


def execute(team, argv, part=False):
    """One command → the lines to print. `part`: one line of `apply`, so an emptied batch stays for the next."""
    cmd = argv[0] if argv else ''
    pos, opt = _parse(argv)
    arg = lambda n: pos[n] if len(pos) > n else None
    if cmd == 'plan':
        return _plan_cmd(team, opt)
    if cmd == 'pull':
        return pull(arg(0) or fail('pull <main .team>'), team)
    t = need(team)
    if cmd == 'summary':
        return [summary(team, t)]
    if cmd == 'apply':
        return _apply(team, t, pos)
    if cmd == 'render':
        out = [f'page: {page_path(team)}']
    elif cmd == 'name':
        b = batch(t, arg(0))
        b['name'] = ' '.join(pos[1:])[:40] or fail('name <B> <words>')
        out = [f"{b['id']}: {b['name']}"]
    elif cmd == 'move':
        out = _move_cmd(team, t, pos)
    elif cmd == 'priority':
        if arg(1) not in PRIORITIES:
            fail(f"priority <I> <{'|'.join(PRIORITIES)}>")
        edit_issue(team, pos[0], lambda i: i.update(priority=pos[1]))
        out = [f'{pos[0]} {pos[1]}']
    elif cmd == 'close':
        out = _close_cmd(team, t, arg(0), arg(1))
    elif cmd == 'archive':
        out = _archive(team, t, pos)
    elif cmd == 'reset':
        out = _reset(team, t, arg(0), opt.get('discard'))
    elif cmd == 'run':
        out = _start(team, t, pos or fail('run <B…|all>'))
    elif cmd == 'running':
        out = _running_cmd(t, arg(0), opt)
    elif cmd in ('collect', 'progress'):
        out = _collect(team, t, arg(0), opt.get('branch'), opt['note'], cmd == 'progress')
    elif cmd == 'merged':
        out = _merged(team, t, arg(0), opt.get('squashed'))
    else:
        fail(f'unknown command {cmd}: plan summary render name move priority close run running progress collect merged archive reset apply pull')
    save(team, t if part else _prune(t))
    return out


def main(argv):
    utf8_stdio()
    team = '.team'
    if '--team' in argv:
        k = argv.index('--team')
        team, argv = argv[k + 1] if len(argv) > k + 1 else team, [*argv[:k], *argv[k + 2:]]
    try:
        print('\n'.join(execute(team, argv)))
    except Exception as x:
        print(str(x) or type(x).__name__, file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
