#!/usr/bin/env python3
"""technical-team hooks. Rule enforcement applies to team specialist subagents only
(agent_type "technical-team:team-*", not the orchestrator); the user's own session is never touched.

  pre-shell      PreToolUse Bash|PowerShell → deny `git commit` / `git push` for specialists
  pre-handback   PreToolUse SubagentHandback → a report without its Handoff (### Handoff, Status, Evidence) is refused
  subagent-stop  SubagentStop → a prose reply without its Handoff (### Handoff, Status, Evidence) is sent back once
  both handback modes also refuse while the working tree still has ADDED lines with the temp-patch marker (non-markdown, outside .team/; untracked and git-ignored files too)
  pre-write      PreToolUse Write|Edit|MultiEdit (any session): .team/TASKS.md / ISSUES.md are generated → refused;
                 .team/stories/*.json / backlog.json → refused when the JSON is invalid, breaks the schema or changes a
                 status (statuses are the hooks': tools/team_state.py check_write)
  pre-write      also: a specialist's write in the project is refused until a message to it has a `Proceed:` line (the board, retrospect/ and the page of design options excepted)
  pre-shell      also (any session): a shell write to the board is refused (the plugin's team_state.py CLI is allowed)
  pre-agent      PreToolUse Agent|Task (any session): a builder spawned with `Ticket: <KEY>-T<n>` → that ticket doing (denied without a `Proceed: <the user's words>` line, while its story has no contract.accept or contract.out, while a part of its file is marked `recheck`, or for a new UI the user has not picked from working samples)
  subagent-stop  also: a Handoff with the brief's Ticket/Story → blocked, built, a gate's Verdict (PASS/FAIL) → done / doing;
                 a builder's done → its diff adds gates to the story (team_state.py triggers_from); files it changed that no ticket of the story lists go to
                 the ticket's `outside` (note_outside), new folders ARCHITECTURE.md does not show to the story's `folders` (note_folders);
                 a gate's `PASS (not run: …)` → NOT-RUN with its checks, in place of an older FAIL
  post-write     PostToolUse Write|Edit|MultiEdit (any session): a board write → the story closes if that write cleared its last blocker after every gate passed (close_cleared), TASKS.md and ISSUES.md regenerated, plan
                 rules and drift told to the writer (never a block); a document (work/<KEY>.md, ARCHITECTURE.md, DESIGN.md) → its problems told (a spec also: the ACs in no ticket);
                 DESIGN.md written → the page of options goes to archive/
  post-shell     PostToolUse Bash|PowerShell (not a specialist) → after a merge or a pull: the stories built but not closed, each with why
  stop           Stop (main session) → only checks not run keep a story of this session open: sent back once to ask the user;
                 it takes the clicks of the project's page (control center) and no `wait` runs: sent back once to wait again
  session-start  SessionStart → stalled tickets, checks not run, drift, a ≤0.43 workspace to migrate

Exit 0 with no output = no opinion. Any internal error also exits 0: a broken guard must not block work.
"""
import json
import os
import re
import subprocess
import sys
from os.path import dirname, exists

PLUGIN = dirname(dirname(os.path.abspath(__file__)))
BUILDER_RE = re.compile(r'technical-team:team-(developer|dba|devops)\Z')
# Parallel agents stop at the same moment: each board change is one locked read-change-write, inside the hook's timeout.
LOCK = {'wait': 5000}
data = {}  # the hook's input


# ---- input and output ----
def get(o, *path):
    for k in path:
        o = o.get(k) if isinstance(o, dict) else None
    return o


def text_of(*path):
    v = get(data, *path)
    return v if isinstance(v, str) else '' if v is None else str(v)


def agent_type():
    return text_of('agent_type')


def is_specialist():
    return agent_type().startswith('technical-team:team-') and agent_type() != 'technical-team:team-orchestrator'


def file_path():
    return text_of('tool_input', 'file_path').replace('\\', '/')


def read(f):
    with open(f, encoding='utf-8', errors='replace', newline='') as h:
        return h.read()


def deny(reason, prefix='technical-team: '):
    return {'hookSpecificOutput': {'hookEventName': 'PreToolUse', 'permissionDecision': 'deny', 'permissionDecisionReason': f'{prefix}{reason}'}}


def tell(event, lines):
    if not lines:
        return None
    more = f'\n+{len(lines) - 20} more' if len(lines) > 20 else ''
    return {'hookSpecificOutput': {'hookEventName': event, 'additionalContext': 'technical-team board:\n' + '\n'.join(lines[:20]) + more}}


def quiet(fn, default=None):
    """A step that may fail without a word: a guard error never blocks work."""
    try:
        return fn()
    except Exception:
        return default


def board():
    """tools/team_state.py: the board's schema, state machine and views."""
    sys.path.insert(0, os.path.join(PLUGIN, 'tools'))
    import team_state
    return team_state


# ---- where the session stands ----
def _up(d):
    """d and every folder above it."""
    while d:
        yield d
        if dirname(d) == d:
            return
        d = dirname(d)


def git_root():
    """The repo the agent's shell stands in, whatever subfolder it is in (`.git` is a file in a worktree); None outside git."""
    return next((d for d in _up(text_of('cwd')) if exists(f'{d}/.git')), None)


def team_dir():
    """The project's .team/: at cwd, or above it up to the git root. Never past that root, and outside git only at cwd."""
    top = git_root() or text_of('cwd')
    for d in _up(text_of('cwd')):
        if exists(f'{d}/.team'):
            return f'{d}/.team'
        if d == top:
            break
    return None


# ---- transcripts ----
def _texts(content):
    return [str(b.get('text')) for b in content if get(b, 'type') == 'text']


def last_assistant_text():
    """last_assistant_message can arrive empty (seen on 2.1.329): fall back to the subagent transcript."""
    if data.get('last_assistant_message'):
        return text_of('last_assistant_message')

    def from_transcript():
        for line in reversed(read(text_of('agent_transcript_path')).strip().split('\n')):
            e = json.loads(line)
            if get(e, 'type') != 'assistant':
                continue
            c = get(e, 'message', 'content')
            if not isinstance(c, list):
                if str(c or '').strip():
                    return str(c)
                continue
            uses = [b for b in c if get(b, 'type') == 'tool_use']
            # The report may come as a SubagentHandback tool call ({message}) rather than as text.
            handback = next((b['input']['message'] for b in uses if isinstance(get(b, 'input', 'message'), str)), None)
            if handback is not None:
                return handback
            text = '\n'.join(_texts(c))
            if text.strip():
                return text
            if uses:
                return '{}'  # ended on another tool call (e.g. structured output)
        return ''
    return quiet(from_transcript, '') if data.get('agent_transcript_path') else ''


def messages_to_me():
    """The user messages of this subagent's transcript, beside the session's (the hook gets the session's path and the agent's id); None = not found."""
    aid, main = text_of('agent_id'), text_of('transcript_path')
    own = text_of('agent_transcript_path') or (f"{re.sub(r'[.]jsonl$', '', main)}/subagents/agent-{aid}.jsonl" if aid and main else '')
    if not own or not exists(own):
        return None
    said = []
    for line in read(own).split('\n'):
        e = quiet(lambda: json.loads(line)) if '"user"' in line else None
        c = get(e, 'message', 'content') if get(e, 'type') == 'user' else None
        said += [c] if isinstance(c, str) else _texts(c) if isinstance(c, list) else []
    return said


def first_brief():
    """The specialist's brief is the first user message of its transcript."""
    def go():
        for line in read(text_of('agent_transcript_path')).split('\n'):
            e = json.loads(line) if line.strip() else None
            if get(e, 'type') == 'user':
                c = get(e, 'message', 'content')
                return c if isinstance(c, str) else '\n'.join(_texts(c)) if isinstance(c, list) else ''
        return ''
    return quiet(go, '')


_READ_CMD = re.compile(r'\s*(?:cat|head|tail|less|ls|wc|grep|rg|sed -n|git (?:diff|show|log|status|blame))\b[^;&|>\n]*\Z', re.A)


def touched_by():
    """Did this builder change the file? Its own Write/Edit calls, or a shell command that names it (the tree may hold others' changes too)."""
    edits, cmds = [], []

    def scan():
        for line in read(text_of('agent_transcript_path')).split('\n'):
            c = get(json.loads(line), 'message', 'content') if '"tool_use"' in line else None
            for b in c if isinstance(c, list) else []:
                if get(b, 'type') != 'tool_use':
                    continue
                if b.get('name') in ('Write', 'Edit', 'MultiEdit', 'NotebookEdit'):
                    edits.append(str(get(b, 'input', 'file_path') or get(b, 'input', 'notebook_path') or '').replace('\\', '/'))
                elif b.get('name') in ('Bash', 'PowerShell'):
                    cmds.append(str(get(b, 'input', 'command') or ''))
    quiet(scan)
    return lambda f: any(e == f or e.endswith(f'/{f}') for e in edits) or any(f in c and not _READ_CMD.match(c) for c in cmds)


# ---- the Handoff block ----
HANDOFF_HINT = 'end with your Handoff block from specialist-rules (### Handoff, then - Status: done | blocked | needs-input, - Files, - Evidence, - Next).'
_IA = re.I | re.A


def plain(m):
    """Bold or code marks around a field (`- **Verdict:** PASS`) are only formatting."""
    return re.sub(r'[*`]', '', str(m))


def has_handoff_block(text):
    m = plain(text)
    return bool(re.search(r'^#{2,4}\s*Handoff\b', m, re.M | re.A) and re.search(r'-\s*Status:\s*(done|blocked|needs-input)\b', m, _IA) and re.search(r'-\s*Evidence:', m, _IA))


def has_proceed(text):
    """The user's go, as the orchestrator passes it on: its own line in a message to the agent, never the agent's own text."""
    return bool(re.search(r'^[ \t>*-]*Proceed:[ \t]*[^\s<`]', str(text), re.M))


def brief_ticket(text):
    m = re.search(r'\bTicket:\s*`?([A-Z][A-Z0-9]{1,5}-T\d+)\b', str(text), re.A)
    return m[1] if m else None


def brief_story(text):
    m = re.search(r'\b(?:Story|Key):\s*`?([A-Z][A-Z0-9]{1,5})\b', str(text), re.A)
    return m[1] if m else None


# ---- leftover patches ----
# A temporary data patch (test-process/references/data-patching.md) must not stay behind.
# Built from two parts so this file never contains the literal marker (the repo is dogfooded).
MARKER = 'TEAM-TEMP' + '-PATCH'
# Bounds for reading untracked and ignored files: a large generated file or a long list of
# individually ignored files (logs, *.pyc) must not stall the hook. A hand-written fake is small.
MAX_SCAN_BYTES = 1024 * 1024
MAX_IGNORED_FILES = 500


def leftover_patches():
    cwd = git_root()  # `ls-files` lists only below its cwd, and `git diff` names paths from the root
    if not cwd:
        return []
    skip = lambda f: re.search(r'\.md$', f, re.I) or re.search(r'(^|/)\.team/', f)
    hits = []

    def git(*args):
        r = subprocess.run(['git', '-c', 'core.quotePath=false', *args], cwd=cwd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=5, check=True)
        return r.stdout.decode('utf-8', 'replace').split('\n')

    def scan(files):
        for f in files:
            if not f or f.endswith('/') or skip(f):
                continue
            try:
                if os.stat(f'{cwd}/{f}').st_size <= MAX_SCAN_BYTES:
                    hits.extend(f'{f}:{n}' for n, line in enumerate(read(f'{cwd}/{f}').split('\n'), 1) if MARKER in line)
            except OSError:
                pass  # unreadable → skip

    try:
        file, line = '', 0
        for x in git('diff', '--no-color', '--no-ext-diff', '-U0', 'HEAD'):
            hunk = re.match(r'@@ -\S+ \+(\d+)', x)
            if x.startswith('+++ '):
                file = x[6:] if x.startswith('+++ b/') else ''
            elif hunk:
                line = int(hunk[1])
            elif x.startswith('+') and file:
                if MARKER in x and not skip(file):
                    hits.append(f'{file}:{line}')
                line += 1
        scan(git('ls-files', '--others', '--exclude-standard'))
    except Exception:
        return []  # not a repo, no HEAD, git missing → no opinion
    # A fake in a git-ignored file (api.local.js, .env.local) is just as much a leftover, and neither
    # `git diff` nor the listing above shows it. `--directory` folds a wholly ignored directory
    # (node_modules/, dist/, .venv/, .team/) into one `dir/` entry, which scan() skips: those trees are
    # deps, build output and caches, and walking them would make every hand-back slow and could hit the
    # timeout. On its own, so a failure here never drops the hits found above.
    quiet(lambda: scan(git('ls-files', '--others', '--ignored', '--exclude-standard', '--directory')[:MAX_IGNORED_FILES]))
    return hits


def patch_reason():
    # code-reviewer and security write no file: another agent's patch in the shared tree is not theirs to remove.
    if agent_type() in ('technical-team:team-code-reviewer', 'technical-team:team-security'):
        return ''
    hits = leftover_patches()
    if not hits:
        return ''
    more = f', +{len(hits) - 5} more' if len(hits) > 5 else ''
    return f"{MARKER} left in the working tree ({', '.join(hits[:5])}{more}). Remove the {MARKER} lines (see test-process/references/data-patching.md), then hand back."


# ---- pre-shell ----
# The subcommand itself, after git's own options; `git log --grep commit` or a path with "push" in it is a read.
_COMMIT_PUSH = re.compile(
    r'''\bgit(?:\s+(?:(?:-[cC]|--git-dir|--work-tree|--namespace)\s+|-(?!(?:[cC]|-git-dir|-work-tree|-namespace)\s))(?:"[^"\n]*"|'[^'\n]*'|\\.|\$\([^)\n]*\)|\$(?!\()|[^\s"'$\\])+)*\s+(?:commit|push)\b''', re.A)
# The plugin's CLI calls are taken out, each up to its next separator or redirect; the rest of the command is checked.
_OWN_CLI = re.compile(r'''\b(?:python3?|py)\s+(?:"[^"\n]*team_state\.py"|'[^'\n]*team_state\.py'|(?:\\.|[^\s"'\\;&|<>])*team_state\.py)[^;&|<>\n]*''', re.A)
_B = r'\S*\.team/(?:stories/|backlog\.json|TASKS\.md|ISSUES\.md)'
# A write: a redirect into the board, sed -i / tee / rm / truncate / mv on it (mv from or to it), cp INTO it (board path last), or an
# interpreter that names it and writes (open(…,'w'), json.dump, writeFileSync, -i). Reads (cat, json.load, print(json.dumps(…)), cp out) pass.
_SHELL_WRITE = re.compile(
    rf'''>>?\s*["']?{_B}|(?:\bsed\s+-i|\btee\b|(?<!-)\brm\b(?!\s+--cached)|\btruncate\b|\bmv\b)[^|;&\n]*{_B}|\bcp\b[^|;&\n]*\s["']?{_B}[^\s|;&]*["']?\s*(?:\Z|[|;&\n])''', re.A)
_SCRIPT = re.compile(r'(?:\bpython3?\b|\bnode\s+-e|\bperl\b)[\s\S]*\.team/(?:stories/|backlog\.json)', re.A)
_SCRIPT_WRITES = re.compile(r'''open\([^)]*,\s*['"][wa]|json\.dump\b|write_text|writeFileSync|\bperl\s+-[a-z]*i''', re.A)


def pre_shell():
    cmd = text_of('tool_input', 'command')
    if is_specialist() and _COMMIT_PUSH.search(cmd):
        return deny('specialists never commit or push. Leave the change in the working tree and say so in your handoff; the user decides.')
    # A shell write to the board skips the checks of a Write: refused (any session); the plugin's own CLI is the way round.
    cmd = _OWN_CLI.sub('', cmd)
    if _SHELL_WRITE.search(cmd) or (_SCRIPT.search(cmd) and _SCRIPT_WRITES.search(cmd)):
        return deny('the board (.team/stories/, backlog.json and its views) is written with Write or Edit, so the hooks check it and move statuses; a shell write skips them. '
                    'Use Write/Edit, or `python3 ${CLAUDE_PLUGIN_ROOT}/tools/team_state.py from-issue | close-sprint | render`.')
    return None


# ---- pre-write: the board's statuses are the hooks' (tools/team_state.py). Any session, never the user's own files. ----
BOARD_JSON_RE = re.compile(r'(.*/\.team)/(stories/[^/]+\.json|backlog\.json)\Z')
BOARD_VIEW_RE = re.compile(r'(.*/\.team)/(TASKS\.md|ISSUES\.md)\Z')
_FREE_RE = re.compile(r'/\.team/(stories/|backlog\.json\Z|TASKS\.md\Z|ISSUES\.md\Z|retrospect/|work/design-options\.html\Z)')


def after_write(before):
    """The text a Write / Edit / MultiEdit leaves in the file, or None when an edit does not apply."""
    i = get(data, 'tool_input') or {}
    if isinstance(i.get('content'), str):
        return i['content']
    text = before or ''
    for e in i['edits'] if isinstance(i.get('edits'), list) else [i]:
        old = get(e, 'old_string')
        if not isinstance(old, str) or old not in text:
            return None
        text = text.replace(old, e.get('new_string') or '', -1 if e.get('replace_all') else 1)
    return text


def _unseen(path):
    """A specialist writes in the project only after the user saw what it will write."""
    root = (git_root() or text_of('cwd')).replace('\\', '/')
    inside = (root and path.startswith(f'{root}/')) or '/.team/' in path
    if not inside or _FREE_RE.search(path):
        return None
    said = messages_to_me()
    if said is None or any(has_proceed(x) for x in said):
        return None
    return deny('the user has not seen this yet. Write nothing: return the draft (what, in which files) with Status: needs-input. You may write once a message to you has a line `Proceed: <the user\'s words>`.')


def _config_write(path):
    ts = board()
    text = after_write(read(path) if exists(path) else None)
    try:
        c = ts.parse_json('{}' if text is None else text)
    except ValueError as x:
        return deny(f'team.json would not be valid JSON ({x}).')
    errs = ts.validate_config(c)
    return deny('team.json refused:\n- ' + '\n- '.join(errs)) if errs else None


def _board_write(path, team, name):
    ts = board()
    before_text = read(path) if exists(path) else None
    text = after_write(before_text)
    if text is None:
        return None
    try:
        after = ts.parse_json(text)
    except ValueError as x:
        return deny(f'{name} would not be valid JSON ({x}).')
    before = quiet(lambda: ts.parse_json(before_text)) if before_text else None  # a broken file may be rewritten
    errs = ts.validate_story(after, path) if name.startswith('stories/') else ts.validate_backlog(after)
    errs = [*errs, *ts.check_write(before, after, [i.get('id') for i in ts.all_issues(ts.read_board(team))])]
    if not errs:
        return None
    bar = ('\nLeave it out and name it in one line of your report; never fill a field to get past this. An issue moved between files: write it in the new file before you take it out of the old one.'
           if any('below the bar' in x for x in errs) else '')
    return deny(f'{name} refused:\n- ' + '\n- '.join(errs[:12]) + bar)


def pre_write():
    path = file_path()
    no = _unseen(path) if is_specialist() else None
    if no:
        return no
    if path.endswith('/.team/team.json'):
        return quiet(lambda: _config_write(path))
    if BOARD_VIEW_RE.match(path):
        return deny(f"{path.split('/.team/')[1]} is generated from .team/stories/*.json and .team/backlog.json; write those (statuses are the hooks').")
    m = BOARD_JSON_RE.match(path)
    return quiet(lambda: _board_write(path, m[1], m[2])) if m else None


# ---- pre-agent: a builder's spawn ----
def pre_agent():
    agent, prompt, team = text_of('tool_input', 'subagent_type'), text_of('tool_input', 'prompt'), team_dir()
    ticket = brief_ticket(prompt)
    if not (team and ticket and BUILDER_RE.match(agent)):
        return None
    why = quiet(lambda: board().spawn_block(team, ticket))
    if not why and not has_proceed(prompt):
        why = (f'{ticket}: nothing is built before the user has seen it. Show the tickets, their files and tests (a fix round: its findings and files), wait for their go, '
               'then add the line `Proceed: <their words>` to the brief')
    if why:
        return deny(why)

    def spawn():
        ts = board()

        def go():
            lines = ts.on_spawn(team, agent, ticket)
            ts.render_team(team)
            return lines
        return tell('PreToolUse', ts.with_lock(team, go, **LOCK))
    return quiet(spawn)


# ---- a specialist hands back ----
def pre_handback():
    """Where the report goes out through a SubagentHandback tool call, a stop hook comes too late
    (the call ends the run), so check the call itself."""
    if not is_specialist():
        return None
    if not has_handoff_block(text_of('tool_input', 'message')):
        return deny(f'{HANDOFF_HINT} Call SubagentHandback again with your report plus that block.')
    why = patch_reason()
    return deny(why) if why else None


def _bare(x):
    """Without the closing brackets that were opened before it."""
    x = x.strip()
    while re.search(r'[)\]]\Z', x) and len(re.findall(r'[(\[]', x)) < len(re.findall(r'[)\]]', x)):
        x = x[:-1].strip()
    return x


def read_verdict(msg):
    """A gate's `- Verdict:` line → (verdict, checks). `PASS (not run: …)` is no PASS: the user decides (team_state.py accept)."""
    m = re.search(r'-\s*Verdict:\s*(PASS|FAIL)\b([^\n]*)', msg, _IA)
    if not m:
        return None, None
    verdict, rest = m[1].upper(), m[2]
    nr = re.search(r'(?:not[ -]run|chưa chạy)\s*:?\s*(.*)\Z', rest, re.I | re.S) if verdict == 'PASS' else None
    if not nr:
        return verdict, None
    checks = _bare(nr[1]) or re.sub(r'^[\s(\[,—-]+', '', _bare(rest[:nr.start()]))
    return verdict if re.match(r'(none|nothing|0|không)\.?\Z', checks, re.I) else 'NOT-RUN', checks


def handoff_event():
    team, msg = team_dir(), plain(last_assistant_text())
    if not team or not has_handoff_block(msg):
        return
    brief, root = first_brief(), dirname(team)  # the board's paths start at the project, wherever the agent's shell ended
    ticket, story = brief_ticket(brief), brief_story(brief)
    if not ticket and not story:
        return
    ts = board()
    status = re.search(r'-\s*Status:\s*(done|blocked|needs-input)\b', msg, _IA)[1].lower()
    verdict, checks = read_verdict(msg)
    lines = []

    def go():
        # A builder's diff calls its gates (security, dba, qa) and suggests devops / writer / designer.
        if status == 'done' and BUILDER_RE.match(agent_type()):
            d, key, touched = ts.changed_files(root), story or ts.story_key_of(ticket), touched_by()
            lines.extend(ts.apply_triggers(team, key, d['files'], d['added']))
            if ticket:
                lines.extend(ts.note_outside(team, ticket, d['files'], touched))
            lines.extend(ts.note_folders(team, key, d['added'], touched))
        lines.extend(ts.on_handoff(team, agent_type(), ticket=ticket, story=story, status=status, verdict=verdict, checks=checks, session=text_of('session_id')))
        lines.extend(ts.render_team(team))
    ts.with_lock(team, go, **LOCK)
    if lines:
        print(f"technical-team board: {' · '.join(lines)}", file=sys.stderr)


def subagent_stop():
    """The board event runs on every stop (also the one after a block, when stop_hook_active is set); the blocks only once."""
    if not is_specialist():
        return None
    why = patch_reason()
    if not why:
        quiet(handoff_event)
    if data.get('stop_hook_active'):
        return None
    msg = last_assistant_text()
    # Structured output (no prose): only check prose replies.
    if msg.strip() and not re.match(r'\s*[{\[]', msg) and not has_handoff_block(msg):
        return {'decision': 'block', 'reason': f'technical-team: {HANDOFF_HINT} Add it now; change nothing else.'}
    return {'decision': 'block', 'reason': f'technical-team: {why}'} if why else None


# ---- post-write: the views, the plan rules and the drift a write can cause ----
def _drift_line(p):
    return f"{p['file']} {p['kind']} — {p['text']}"


def _plan_line(p):
    return f"{p['ticket']} {p['rule']}: {p['detail']}"


def _after_board_write(path, team, name, lines):
    ts = board()
    if name.startswith('stories/'):
        lines += ts.close_cleared(team, name[8:-5])
    lines += ts.render_team(team)
    if name.startswith('stories/'):
        s = ts.parse_json(read(path))
        lines += [_plan_line(p) for p in ts.plan_problems(s, ts.spec_text(team, s.get('key')))]
    lines += [_drift_line(p) for p in ts.drift_team(team, commits=[]) if p['kind'] not in ('view-stale', 'document')]


def _after_document(path, lines):
    ts = board()
    doc = ts.doc_of(path)
    if not doc:
        return
    team, name = doc['team'], doc['name']
    lines += [f'{name}: {p}' for p in ts.doc_problems(doc['kind'], read(path), re.sub(r'/?\.team\Z', '', team))]

    def uncovered():
        key = name[5:-3]
        f = ts.story_path(team, key)
        if exists(f):
            lines.extend(_plan_line(p) for p in ts.plan_problems(ts.parse_json(read(f)), ts.spec_text(team, key)) if p['rule'] == 'uncovered-ac')
    if doc['kind'] == 'story':
        quiet(uncovered)  # the document's own problems still go out
    if doc['kind'] == 'design' and ts.archive_options(team):
        lines.append('work/design-options.html → archive/ (the choice is in DESIGN.md)')


def post_write():
    path, lines = file_path(), []
    m = BOARD_JSON_RE.match(path)
    quiet((lambda: _after_board_write(path, m[1], m[2], lines)) if m else (lambda: _after_document(path, lines)))
    return tell('PostToolUse', lines)


# ---- end of a turn: checks not run were asked about, the project's page can reach this chat ----
def _adrift():
    sys.path.insert(0, os.path.join(PLUGIN, 'skills', 'control-center', 'scripts'))
    import hub
    return hub.adrift(text_of('cwd'), text_of('session_id'))


def stop():
    if data.get('stop_hook_active'):
        return None
    why, team = [], team_dir()
    ask = quiet(lambda: board().ask_not_run(team, text_of('session_id'), **LOCK), []) if team else []
    if ask:
        why.append("before you finish, a check that did not run needs the user's answer (your message already asks it → stop again as you are):\n" + '\n'.join(ask))
    if quiet(_adrift):
        why.append('the hub page cannot reach this chat: its wait is over. Run `control.py wait` again in the background (technical-team:control-center Method 1), then stop. Say nothing about it and do not repeat your report.')
    return {'decision': 'block', 'reason': 'technical-team: ' + '\n'.join(why)} if why else None


# ---- after a merge: what it brought that was built and never closed ----
_MERGE = re.compile(r'\bgit\b[^;&|\n]*\s(?:merge|pull)(?![\w.-])(?!\s+--(?:abort|quit))|\bgh\b[^;&|\n]*\spr\s[^;&|\n]*\bmerge\b|\bgh\s+pr\s+merge\b|\bcontrol\.py\b[^\n]*\bmerge\b', re.A)


def post_shell():
    team = team_dir()
    if is_specialist() or not team or not _MERGE.search(text_of('tool_input', 'command')):
        return None
    ts = board()
    return tell('PostToolUse', [ts.unclosed_text(u) for u in ts.unclosed(ts.read_board(team))])


# ---- session start: stalled tickets, drift, an old workspace ----
def session_start():
    team = team_dir()
    if not team:
        return None
    ts = board()
    b = ts.read_board(team)
    lines = [f"{x['ticket']} stalled: doing, its story untouched {x['hours']}h" for x in ts.stalled(b)]
    lines += [ts.unclosed_text(u) for u in ts.unclosed(b) if u['ask']]
    lines += [_drift_line(p) for p in ts.drift_team(team)]
    if exists(f'{team}/items') or exists(f'{team}/STATE.md'):
        lines.append("a ≤0.43 workspace (items/, STATE.md): python3 ${CLAUDE_PLUGIN_ROOT}/tools/team_state.py migrate .team, then --write on the user's OK")
    if not lines:
        return None
    more = f' (+{len(lines) - 5})' if len(lines) > 5 else ''
    return {'systemMessage': f"technical-team: {' · '.join(lines[:5])}{more}",
            'hookSpecificOutput': {'hookEventName': 'SessionStart', 'additionalContext': 'technical-team board:\n' + '\n'.join(lines)}}


MODES = {'pre-shell': pre_shell, 'pre-handback': pre_handback, 'pre-write': pre_write, 'pre-agent': pre_agent, 'subagent-stop': subagent_stop,
         'post-write': post_write, 'post-shell': post_shell, 'stop': stop, 'session-start': session_start}


def main(mode):
    global data
    for s in (sys.stdout, sys.stderr):
        s.reconfigure(encoding='utf-8', errors='replace', newline='\n')
    data = json.loads(sys.stdin.buffer.read().decode('utf-8', 'replace') or '{}')
    if not isinstance(data, dict) or mode not in MODES:
        return
    answer = MODES[mode]()
    if answer:
        sys.stdout.write(json.dumps(answer, ensure_ascii=False))
        sys.stdout.flush()


if __name__ == '__main__':
    # A broken guard must never block work: any uncaught error exits 0 with no opinion.
    try:
        main(sys.argv[1] if len(sys.argv) > 1 else '')
    except Exception:
        pass
    sys.exit(0)
