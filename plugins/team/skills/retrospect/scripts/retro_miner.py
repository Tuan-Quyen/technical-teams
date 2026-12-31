#!/usr/bin/env python3
"""Retrospect miner for the technical team (skill `retrospect`): scans the local Claude Code transcripts (CLI and desktop
both write ~/.claude/projects/<project>/<session>.jsonl, subagents under <session>/subagents/, workflow agents under
subagents/workflows/wf_*/) and turns them into counts and signals with evidence (file:line @time + a redacted snippet).
Every signal is a keyword heuristic: open it with --show before citing it. Read-only, local only: no network,
writes only to --out.

  python3 retro_miner.py [--days 14] [--out <dir>] [--project <substr>] [--exclude-project <substr>]...
                      [--exclude-session <id>] [--root <projects dir>] [--plugin technical-team] [--plugin-root <dir>]
                      [--include-dev] [--include-probes] [--since <ISO>] [--all-versions] [--now <ISO>]

Only sessions on the plugin version being audited count (older versions are not this plugin any more): a session
whose cache path shows the current version, or one with no released version (a --plugin-dir run) that started on or
after the version's start (--since, else the plugin.json install time). The previous digest next to --out
(.team/retrospect/<date>/evidence/) gives the "last retro" column, so each version is compared with the one before.

  python3 retro_miner.py --show <project>/<session>.jsonl:L<n> [--radius 4]   → the context of one evidence item

→ <out>/digest.md (short, for the retrospector) and <out>/digest.json (everything).
"""
import json
import math
import os
import re
import sys
import tempfile
from decimal import ROUND_HALF_UP, Decimal
from os.path import abspath, dirname, exists, expanduser, isdir, join, relpath

PLUGIN_ROOT = dirname(dirname(dirname(dirname(abspath(__file__)))))
sys.path.insert(0, join(PLUGIN_ROOT, 'tools'))
from team_state import arr, drift_team, dumps, get, iso, ms_of, now_ms, uniq, utf8_stdio  # noqa: E402

DAYS = {'min': 7, 'max': 30, 'def': 14}
DAY = 864e5
MIN_SESSIONS_FOR_UNUSED = 5
PROBE_COST = 50_000  # a session under this many cost-tokens, with ≤1 agent run and no command, is a probe
LONG_PROMPT = 1500  # chars: a long prompt written from scratch
LARGE_PASTE = 4000  # chars: a paste
SNIP = 200
LIST = 15  # rows per list in digest.md; digest.json has all
PROJECTS = join(expanduser('~'), '.claude', 'projects')
_PLUGIN_SRC = re.compile(r'plugins/team/(agents|commands|skills|workflows|hooks|tools|templates)/|plugins/team/\.claude-plugin/')
_SCRATCH = re.compile('scratchpad', re.I)
_IA = re.I | re.A


# ---- numbers and text ----
def js_round(x):
    """Halves go up."""
    return math.floor(x + 0.5)


def fixed(x, digits):
    """x rounded to `digits` decimals, halves up; a whole number has no `.0`."""
    v = float(Decimal(x).quantize(Decimal(1).scaleb(-digits), ROUND_HALF_UP))
    return int(v) if v.is_integer() else v


def pct(a, b):
    return js_round(100 * a / b) if b else 0


def median(xs):
    a = sorted(xs)
    if not a:
        return 0
    return a[len(a) // 2] if len(a) % 2 else (a[len(a) // 2 - 1] + a[len(a) // 2]) / 2


def _n(u, k):
    return get(u, k) or 0


def cost_tokens(u):
    """Cost-equivalent tokens, in units of one uncached input token (cache write 1.25×, cache read 0.1×, output 5×)."""
    return js_round(_n(u, 'input_tokens') + 1.25 * _n(u, 'cache_creation_input_tokens') + 0.1 * _n(u, 'cache_read_input_tokens') + 5 * _n(u, 'output_tokens'))


def _context_tokens(u):
    return _n(u, 'input_tokens') + _n(u, 'cache_creation_input_tokens') + _n(u, 'cache_read_input_tokens')


def ms(at):
    """An ISO timestamp → ms since the epoch, or None."""
    try:
        return ms_of(at) if at else None
    except (TypeError, ValueError):
        return None


_SECRET = re.compile(r'''(sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|xox[abp]-[A-Za-z0-9-]{10,}|Bearer\s+[A-Za-z0-9._~+/-]{12,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+'''
                     r'''|(?<![A-Za-z0-9_])(?:password|passwd|pwd|secret|token|api[_-]?key)(?![A-Za-z0-9_])\s*["']?\s*[:=]\s*["']?[^\s"',;]+)''', re.I)


def redact(s):
    return _SECRET.sub('[REDACTED]', '' if s is None else str(s))


def snip(s, n=SNIP):
    return redact(re.sub(r'\s+', ' ', '' if s is None else str(s)).strip())[:n]


def _text(v):
    return v if isinstance(v, str) else '' if v is None else str(v)


def _slashes(p):
    return _text(p).replace('\\', '/')


def _group(items, key):
    out = {}
    for x in items:
        out.setdefault(key(x), []).append(x)
    return out


def _bump(m, k, by=1):
    m[k] = m.get(k, 0) + by


def _most(m):
    return sorted(m.items(), key=lambda kv: -kv[1])


# ---- what the text of a session says ----
# Guard messages from hooks/guard.py, keyed by rule.
_GUARD_RULES = [
    ('handoff-missing', re.compile(r'end with your Handoff block')),
    ('no-commit', re.compile(r'specialists never commit or push')),
    ('board-view', re.compile(r'is generated from \.team/stories/')),
    ('board-write', re.compile(r'technical-team: \S+\.json (refused:|would not be valid JSON)')),
    ('board-shell', re.compile(r'the board \(\.team/stories/.* is written with Write or Edit')),
    ('builder-spawn', re.compile(r"before a builder's spawn|the spec changed after that part was approved|was dropped by the user: open a new issue")),
    ('no-proceed', re.compile(r'nothing is built before the user has seen it|the user has not seen this yet')),
    ('temp-patch', re.compile(r'TEMP-PATCH left in the working tree')),
]
# A refusal in a tool result: with the harness's hook prefix, or the guard's own text alone.
_REFUSED = re.compile(r'hook (error|blocking)|^technical-team: ', re.I)
_HOOK_ERROR = re.compile(r'hook_blocking_error|hook_error')
STATUSES = ['done', 'blocked', 'needs-input']


def _guard_rule(text):
    return next((rule for rule, rx in _GUARD_RULES if rx.search(text)), None)


# Work type of a prompt (English and Vietnamese keywords; first match wins).
WORK_TYPES = [(kind, re.compile(rx, re.I)) for kind, rx in [
    ('fix', r'\b(bug|fix|error|crash|fail(s|ed|ing)?|broken|regression)\b|lỗi|sửa|hỏng|không chạy'),
    ('test', r'\b(tests?|coverage|e2e)\b|kiểm thử'),
    ('review', r'\b(review|audit|retro)\b|đánh giá|kiểm tra lại'),
    ('infra', r'\b(deploy|ci|cd|docker|k8s|kubernetes|pipeline|release|infra)\b|triển khai'),
    ('docs', r'\b(readme|docs?|changelog|runbook)\b|tài liệu'),
    ('feature', r'\b(add|implement|build|create|feature|support)\b|thêm|tạo|tính năng|làm (một|1|cho)'),
    ('question', r'\?\s*\Z|^(what|why|how|which|can|does|is)\b|^(tại sao|làm sao|có nên|cái gì|là gì)'),
]]


def work_type(t):
    return next((kind for kind, rx in WORK_TYPES if rx.search(t)), 'other')


# A prompt right after a team run that pushes back on it.
CORRECTION_RE = re.compile(r"^(no\b|nope|wrong|not (what|right|correct)|that'?s not|still\b|again\b|undo|revert|why did you|you (forgot|missed|broke))|\b(doesn'?t work|didn'?t work|not working|still (fails?|broken|wrong))\b"
                           r'|^(không|ko|sai|chưa|vẫn)\b|không đúng|sai rồi|làm lại|sửa lại|vẫn (lỗi|sai|chưa)|chưa đúng|chưa được', re.I)
_TEST_CMD = re.compile(r'\b(test|tests|vitest|jest|pytest|mocha|playwright|go test|cargo test|dotnet test|npm t)\b', re.I)
_NO_KEY = re.compile(r'(cat|ls|head|tail|grep|rg|sed|awk|echo|find|pwd|wc|type|dir|mkdir|rm|cp|mv|sleep|Get-Content|Get-ChildItem|Select-String)\Z', re.I)


def norm_bash(cmd):
    """A shell command's stable key ("npm run test", "git status"): the first real command, its leading plain words only."""
    first = _text(cmd).split('\n')[0]
    if re.search(r'<<|^\s*(for|while|if|do)\b', first):
        return None
    parts = [x.strip() for x in re.split(r'&&|\|\||;|\|', first)]
    t = next((x for x in parts if x and not re.match(r'(cd|set|export|\$env:)\b', x, re.I)), '').split()
    if not t or not re.match(r'[A-Za-z][\w.-]*\Z', t[0], re.A) or _NO_KEY.match(t[0]):
        return None
    words = [t[0]]
    for w in t[1:3]:
        if not re.match(r'[a-z][\w:.-]*\Z', w, re.A):
            break
        words.append(w)
    return ' '.join(words)


def prompt_key(t):
    """A prompt's key for "the same instruction again": lowercase, no digits, paths, quotes or punctuation; first 80 chars."""
    t = re.sub(r'''[`'"][^`'"]*[`'"]''', ' ', _text(t).lower())
    t = re.sub(r'[^\w\s]|[\d_]', ' ', re.sub(r'\S*[\\/]\S*', ' ', t))
    return re.sub(r'\s+', ' ', t).strip()[:80]


def _opening(t):
    return ' '.join(prompt_key(t).split(' ')[:4])


def _active_seconds(times):
    """Time actually spent: gaps over 5 minutes (a resumed agent, a wait for the user) do not count."""
    return js_round(sum(min(300e3, max(0, b - a)) for a, b in zip(times, times[1:])) / 1000)


def text_of(c):
    """The text of a message's content, whatever its shape."""
    if isinstance(c, str):
        return c
    if not isinstance(c, list):
        return ''
    return '\n'.join(b if isinstance(b, str) else b['text'] if isinstance(get(b, 'text'), str) else text_of(get(b, 'content')) for b in c)


# A sign-in, OTP or storage wipe done by a tool call (reading a file named login.* is not one).
_SETUP = re.compile(r'''\b(sign[ _-]?in|log[ _-]?in|otp|verification code|clearState["']?:\s*true|pm clear|simctl (erase|uninstall)|clear_?(app_?)?(data|storage)|localStorage\.clear|clearCookies)\b''', _IA)
_READ_CMD = re.compile(r'\s*(cat|head|tail|less|grep|rg|ugrep|sed -n|ls|find|git|wc|echo)\b')


def _is_setup(name, i):
    if name in SHELLS:
        cmd = _text(i.get('command'))
        return not _READ_CMD.match(cmd) and bool(_SETUP.search(cmd))
    return name.startswith('mcp__') and bool(_SETUP.search(dumps(i)))


SHELLS = ('Bash', 'PowerShell')
WRITERS = ('Edit', 'Write', 'MultiEdit')
_NOT_CODE = re.compile(r'\.(md|txt|json)\Z', re.I)


# ---- the plugin ----
def _md(folder):
    return sorted(f[:-3] for f in os.listdir(folder) if f.endswith('.md')) if exists(folder) else []


def _slurp(f):
    try:
        with open(f, encoding='utf-8', errors='replace') as h:
            return h.read()
    except OSError:
        return ''


def inventory(root=PLUGIN_ROOT):
    """What the plugin ships, with each definition's description and size (to compare triggers and prompt length)."""
    agents, commands, preloaded = _md(join(root, 'agents')), _md(join(root, 'commands')), []
    for a in agents:
        m = re.search(r'^skills:\s*\[(.*)\]', _slurp(join(root, 'agents', f'{a}.md')), re.M)
        preloaded += [re.sub('["\']', '', s.strip()).split(':')[-1] for s in m[1].split(',')] if m else []
    skills = sorted(f for f in os.listdir(join(root, 'skills')) if not f.startswith('.')) if exists(join(root, 'skills')) else []
    flows = sorted(f'team-{f[:-3]}' for f in os.listdir(join(root, 'workflows')) if f.endswith('.js')) if exists(join(root, 'workflows')) else []
    found = [*[('agent', n, f'agents/{n}.md') for n in agents], *[('command', n, f'commands/{n}.md') for n in commands],
             *[('skill', n, f'skills/{n}/SKILL.md') for n in skills], *[('workflow', n, f'workflows/{n[5:]}.js') for n in flows]]
    definitions = []
    for kind, name, file in found:
        text = _slurp(join(root, file))
        m = re.search(r'^description:\s*"?(.+?)"?\s*$', text, re.M) if kind != 'workflow' else None
        definitions.append({'kind': kind, 'name': name, 'file': file, 'words': len(text.split()), 'description': m[1] if m else ''})
    try:
        version = json.loads(_slurp(join(root, '.claude-plugin', 'plugin.json'))).get('version')
    except ValueError:
        version = None
    return {'root': root, 'agents': agents, 'commands': commands, 'skills': [s for s in skills if s not in preloaded], 'preloadedSkills': uniq(preloaded), 'workflows': flows, 'version': version, 'definitions': definitions}


# ---- one transcript ----
def _entries(file):
    """(line number, entry, raw line) of a transcript."""
    try:
        h = open(file, encoding='utf-8', errors='replace', newline='\n')
    except OSError:
        return
    with h:
        for n, line in enumerate(h, 1):
            if len(line) < 3 or line.startswith('{"type":"api-request'):
                continue  # request mirrors duplicate the real entries
            try:
                o = json.loads(line)
            except ValueError:
                continue
            if isinstance(o, dict):
                yield n, o, line


def _agent_files(folder):
    """Agent runs only (agent-*.jsonl); workflow journals and other files are not runs."""
    return [join(d, f) for d, dirs, files in _walk(folder) for f in files if re.match(r'agent-.*\.jsonl\Z', f)]


def _walk(folder):
    for d, dirs, files in os.walk(folder):
        dirs.sort()
        yield d, dirs, sorted(files)


class Scan:
    """What every scan needs: the window, the plugin, and how its version shows in a path."""

    def __init__(self, root, cutoff, plugin, inv):
        self.root, self.cutoff, self.prefix, self.inv = root, cutoff, f'{plugin}:', inv
        self.version = re.compile(re.escape(plugin) + r'[\\/]+([0-9]+\.[0-9]+\.[0-9]+)[\\/]')
        # --plugin-dir: a working copy, no version in the path.
        self.dev = re.compile(r'plugins[\\/]+team[\\/]+(agents|commands|skills|workflows|hooks|tools|templates)[\\/]')

    def version_in(self, raw):
        m = self.version.search(raw)
        return m[1] if m else 'dev' if self.dev.search(raw) else None

    def in_window(self, at):
        t = ms(at)
        return not at or (t is not None and t >= self.cutoff)

    def evidence(self, file):
        """(line, time, text) → one evidence item of this file."""
        ref = relpath(file, self.root).replace(os.sep, '/')
        return lambda n, at, text: {'ref': f'{ref}:L{n}', 'ts': at or None, 'snippet': snip(text)}

    def own(self, name):
        """The part after `technical-team:`, or None for a name of something else."""
        return name[len(self.prefix):] if name.startswith(self.prefix) else None


# A write to the team workspace: an item JSON (its last full state, and the turn touched it), and the issues in it or in
# backlog.json marked `escaped: <KEY>` (a bug in code a closed story changed).
# ≤0.43 wrote .team/items/<slug>.json; 0.44 writes one story per file, .team/stories/<KEY>.json (same role here).
_ITEM = r'(?:items/([a-z0-9][a-z0-9-]{0,47})|stories/([A-Z][A-Z0-9]{1,5}))\.json'
_ITEM_FILE = re.compile(r'/\.team/' + _ITEM + r'\Z')
_BOARD_FILE = re.compile(r'/\.team/(stories/[^/]+|backlog)\.json\Z')
_ESCAPED = re.compile(r'"escaped"\s*:\s*"([A-Z][A-Z0-9]{1,5})"')
# The orchestrator also writes items from the shell (a heredoc, a python one-off): the turn touched the item,
# a heredoc gives its full text, other edits leave its state unknown. Each is counted (bashItemWrites): such a
# write skips the post-write hook (0.44+ refuses shell writes to the board; a count above 0 there is drift).
_BASH_ITEM = re.compile(r'\.team/' + _ITEM)
_HEREDOC_ITEM = re.compile(r'''(?:cat|tee)\s*>\s*\S*\.team/items/([a-z0-9][a-z0-9-]{0,47})\.json\s*<<-?\s*['"]?(\w+)['"]?\n([\s\S]*?)\n\2\b''')
_SHELL_WRITES = re.compile(r'(>\s*\S*\.team/(?:items|stories)/|json\.dump|writeFileSync|sed -i|\bmv\b|\bcp\b)')


class Session:
    """One session's transcript and its agent runs. `s` is its record in digest.json."""

    def __init__(self, scan, project, sid, file, subs):
        self.scan, self.ev = scan, scan.evidence(file)
        self.s = s = {'project': project, 'id': sid, 'ref': f'{project}/{sid}.jsonl', 'cwd': None, 'start': None, 'end': None, 'entrypoint': None, 'ccVersion': None, 'firstUuid': None,
                      'usesPlugin': False, 'dev': False, 'probe': False, 'editsPlugin': False, 'codeChanged': False, 'tested': False, 'reviewed': False, 'leadContextMax': 0, 'leadCost': 0,
                      **{k: [] for k in ('pluginVersions', 'commands', 'spawns', 'workflows', 'skills', 'leadEdits', 'otherAgents', 'bash', 'prompts', 'corrections', 'interrupts', 'compactions', 'apiErrors', 'hookErrors',
                                         'guard', 'agents', 'turns', 'escapes', 'bashItemWrites')}}
        self.versions, self.item_text, self.item_states = set(), {}, {}
        self.turn = None  # the current user prompt and the team piece that ran in its turn
        self._new_turn()
        for n, o, raw in _entries(file):
            self.versions.add(scan.version_in(raw))
            if scan.in_window(o.get('timestamp')):
                self._entry(n, o)
        self._end_turn()
        # An agent run with no entry inside the window (an older run of a resumed session) does not count.
        s['agents'] = [a for a in (AgentRun(self, f).a for f in subs) if a['ref']]
        self._sum_up()

    # Per user turn: the orchestrator's cost and time, and the items it touched (tokensPerItem counts the lead too).
    def _new_turn(self):
        self.cost, self.times, self.items = 0, [], []

    def _end_turn(self):
        if self.cost or self.items:
            self.s['turns'].append({'cost': self.cost, 'times': self.times, 'items': uniq(self.items)})
        self._new_turn()

    def _team_use(self, actor):
        if self.turn:
            self.turn['prompt']['withTeam'], self.turn['actor'] = True, actor

    def _entry(self, n, o):
        s, at, kind = self.s, o.get('timestamp'), o.get('type')
        if at:
            s['start'], s['end'] = s['start'] or at, at
        for k, src in (('firstUuid', 'uuid'), ('cwd', 'cwd'), ('entrypoint', 'entrypoint'), ('ccVersion', 'version')):
            s[k] = s[k] or o.get(src) or None
        note = lambda text: self.ev(n, at, text)
        if kind == 'assistant':
            self._assistant(o, at, note)
        elif kind == 'user':
            self._user(o, note)
        elif kind == 'attachment' and _HOOK_ERROR.search(_text(get(o, 'attachment', 'type'))):
            self.guard(dumps(o['attachment']), 'orchestrator', note)
        elif kind == 'system':
            if o.get('subtype') == 'compact_boundary':
                s['compactions'].append(note('compaction'))
            s['hookErrors'] += [note(e) for e in arr(o.get('hookErrors'))]

    def guard(self, text, who, note):
        rule = _guard_rule(text)
        if rule:
            self.s['guard'].append({'rule': rule, 'who': who, **note(text)})

    def _assistant(self, o, at, note):
        s, content, u = self.s, get(o, 'message', 'content'), get(o, 'message', 'usage')
        if u:
            cost = cost_tokens(u)
            s['leadContextMax'] = max(s['leadContextMax'], _context_tokens(u))
            s['leadCost'] += cost
            self.cost += cost
        if at:
            self.times.append(ms(at))
        if o.get('isApiErrorMessage') or o.get('apiError'):
            s['apiErrors'].append(note(text_of(content)))
        for b in arr(content):
            if get(b, 'type') == 'tool_use':
                self._tool(b.get('name') or '', b.get('input') if isinstance(b.get('input'), dict) else {}, note)

    def _tool(self, name, i, note):
        s, own = self.s, self.scan.own
        if name in ('Agent', 'Task'):
            kind = _text(i.get('subagent_type')) or 'general-purpose'
            role = own(kind)
            s['otherAgents' if role is None else 'spawns'].append({'type': kind, 'model': i.get('model') or None, 'briefChars': len(_text(i.get('prompt'))), **note(i.get('description') or i.get('prompt'))})
            if role is not None:
                self._team_use(f'agent:{role}')
                s['codeChanged'] |= bool(re.search(r'team-(developer|dba|devops)\Z', kind))
                s['reviewed'] |= bool(re.search(r'team-(code-reviewer|qa|security)\Z', kind))
        elif name == 'Workflow' and own(_text(i.get('name'))) is not None:
            flow = own(i['name'])
            s['workflows'].append({'name': flow, **note(i['name'])})
            self._team_use(f'workflow:{flow}')
            if re.search(r'build-loop|review|release', flow):
                s['reviewed'] = s['tested'] = True
        elif name == 'Skill' and own(_text(i.get('skill'))) is not None:
            # The flow invokes commands with the Skill tool too (`retrospect` is both: the orchestrator runs the command).
            skill = own(i['skill'])
            command = skill in self.scan.inv['commands']
            if command:
                s['commands'].append({'name': skill, **note(i.get('args') or i['skill'])})
            else:
                s['skills'].append({'name': skill, 'who': 'orchestrator', **note(i['skill'])})
            self._team_use(f"{'command' if command else 'skill'}:{skill}")
        elif name in WRITERS or name == 'NotebookEdit':
            fp = _slashes(i.get('file_path') or i.get('notebook_path'))
            s['editsPlugin'] |= bool(_PLUGIN_SRC.search(fp))
            self.team_write(fp, i, note(f'{name} {fp}'), self.items)
            if fp and '/.team/' not in fp and '/.claude/' not in fp:
                s['leadEdits'].append({'file': '/'.join(fp.split('/')[-2:]), **note(f'{name} {fp}')})
                s['codeChanged'] |= not _NOT_CODE.search(fp)
        elif name in SHELLS:
            cmd = _text(i.get('command'))
            self.shell(cmd, 'orchestrator', note)
            self._bash_item_write(cmd, note(cmd))

    def shell(self, cmd, who, note):
        key = norm_bash(cmd)
        if key:
            self.s['bash'].append({'key': key, 'who': who, **note(cmd)})
        self.s['tested'] |= bool(_TEST_CMD.search(cmd))

    def _user(self, o, note):
        s, c = self.s, get(o, 'message', 'content')
        if isinstance(c, str) or (isinstance(c, list) and all(get(b, 'type') == 'text' for b in c)):
            t = text_of(c)
            m = re.search(rf'<command-name>/{re.escape(self.scan.prefix)}([\w-]+)</command-name>', t, re.A)
            if m:
                a = re.search(r'<command-args>([\s\S]*?)</command-args>', t)
                args = a[1] if a else ''
                s['commands'].append({'name': m[1], **note(args or m[0])})
                self._prompt({'text': redact(args)[:500], 'len': len(args), 'type': work_type(args or m[1]), 'withTeam': True, **note(f'/{m[1]} {args}')}, f'command:{m[1]}')
            elif '[Request interrupted by user' in t:
                s['interrupts'].append(note(t))
            elif not o.get('isMeta') and not o.get('isCompactSummary') and t.strip() and not re.match(r'\s*<', t):
                # A team piece ran in the previous turn and this prompt pushes back → a correction of that piece.
                if get(self.turn, 'actor') and CORRECTION_RE.search(t.strip()):
                    s['corrections'].append({'actor': self.turn['actor'], **note(t)})
                pasted = bool(re.search(r'###\s*Handoff|^\s*-\s*Status:\s*\w+', t, re.I | re.M))
                self._prompt({'text': redact(t)[:500], 'len': len(t), 'type': work_type(t), 'withTeam': False, 'handoffPaste': pasted, **note(t)}, None)
        for b in arr(c):
            if get(b, 'type') == 'tool_result':
                t = text_of(b.get('content'))
                if _REFUSED.search(t[:120]):
                    self.guard(t, 'orchestrator', note)

    def _prompt(self, p, actor):
        self.s['prompts'].append(p)
        self.turn = {'prompt': p, 'actor': actor}
        self._end_turn()

    # ---- writes to the workspace ----
    def _item(self, slug, text, at):
        """The item's last known text, and its state when that is valid JSON (not in the middle of an edit)."""
        self.item_text[slug] = text
        try:
            self.item_states[slug] = {**json.loads(text), 'ts': at}
        except (TypeError, ValueError):
            pass

    def _bash_item_write(self, cmd, e):
        if not re.search(r'\.team/(items|stories)/', cmd) or not _SHELL_WRITES.search(cmd):
            return
        self.items += [m[1] or m[2] for m in _BASH_ITEM.finditer(cmd)]
        self.s['bashItemWrites'].append(e)
        for m in _HEREDOC_ITEM.finditer(cmd):
            self._item(m[1], m[3], e['ts'])

    def _escapes(self, i, e):
        """The issue a mark belongs to: the nearest `id` before it in the written text; none there → the write itself, still counted."""
        texts = [_text(i['content'])] if i.get('content') is not None else [_text(get(x, 'new_string')) for x in i.get('edits') or [i]]
        for text in texts:
            for m in _ESCAPED.finditer(text):
                ids = re.findall(r'"id"\s*:\s*"(I[0-9]+)"', text[:m.start()])
                self.s['escapes'].append({'id': ids[-1] if ids else e['ref'], 'from': m[1], **e})

    def team_write(self, fp, i, e, touched):
        if _BOARD_FILE.search(fp):
            self._escapes(i, e)
        m = _ITEM_FILE.search(fp)
        if not m:
            return
        slug = m[1] or m[2]
        touched.append(slug)
        # A Write gives the whole item; an Edit is replayed on the last text known for it (no text yet → skipped).
        text = i.get('content')
        if not isinstance(text, str):
            text = self.item_text.get(slug)
            for x in (i.get('edits') or [i]) if text is not None else []:
                old = get(x, 'old_string')
                if not isinstance(old, str) or old not in text:
                    return
                text = text.replace(old, _text(x.get('new_string')), -1 if x.get('replace_all') else 1)
        if text is not None:
            self._item(slug, text, e['ts'])

    def _sum_up(self):
        s, own = self.s, self.scan.own
        s['usesPlugin'] = bool(s['commands'] or s['spawns'] or s['workflows'] or s['skills']) or any(own(a['type'] or '') is not None for a in s['agents'])
        cost = s['leadCost'] + sum(a['cost'] for a in s['agents'])
        # A probe: tiny, or run from a scratchpad (test sessions the user or an agent set up to try the plugin).
        s['scratch'] = bool(_SCRATCH.search(s['project']) or _SCRATCH.search(s['cwd'] or ''))
        s['probe'] = s['scratch'] or (s['usesPlugin'] and cost < PROBE_COST and len(s['agents']) <= 1 and not s['commands'] and not s['workflows'])
        # Plugin development: the cwd is the plugin repo, or the session edited the plugin's own source (the repo may be gone).
        s['dev'] = s['editsPlugin'] or bool(s['cwd'] and exists(join(s['cwd'], 'plugins', 'team', '.claude-plugin', 'plugin.json')))
        s['pluginVersions'] = sorted(self.versions - {None})


class AgentRun:
    """One agent's transcript. `a` is its record in digest.json; what the session counts goes to the session."""

    def __init__(self, session, file):
        scan, self.session, self.ev = session.scan, session, session.scan.evidence(file)
        try:
            meta = json.loads(_slurp(re.sub(r'\.jsonl\Z', '.meta.json', file)))
        except ValueError:
            meta = {}
        self.a = a = {'type': get(meta, 'agentType') or None, 'model': get(meta, 'model') or None, 'workflow': next((p for p in file.split(os.sep) if p.startswith('wf_')), None), 'description': snip(get(meta, 'description')),
                      'ref': None, 'start': None, 'end': None, 'cost': 0, 'item': None, 'files': [], 'toolCalls': 0, 'toolErrors': [], 'denials': [], 'setups': [], 'retest': False, 'structured': None, 'statusRef': None}
        self.who, self.names, self.last, times = a['type'] or 'agent', {}, '', []
        # handoff-missing counts once per run: a pre-handback deny, the subagent-stop block after it and stop blocks on
        # replies after a delivered report are one miss. A new message to the agent (a resume) starts the next run.
        self.attempt, self.missed_at = 0, -1
        for n, o, raw in _entries(file):
            session.versions.add(scan.version_in(raw))
            at = o.get('timestamp')
            if not scan.in_window(at):
                continue
            note = lambda text, n=n, at=at: self.ev(n, at, text)
            a['ref'] = a['ref'] or note('')['ref']
            if at:
                a['start'], a['end'] = a['start'] or at, at
                times.append(ms(at))
            if o.get('type') == 'assistant':
                self._assistant(o, note)
            elif o.get('type') == 'user':
                self._user(o, note)
            elif o.get('type') == 'attachment' and _HOOK_ERROR.search(_text(get(o, 'attachment', 'type'))):
                self._guard(dumps(o['attachment']), note)
        a['durationS'], a['files'] = _active_seconds(times), uniq(a['files'])
        self._handoff()

    def _guard(self, text, note):
        """True when the text is a guard's refusal."""
        rule = _guard_rule(text)
        if rule == 'handoff-missing' and self.missed_at == self.attempt:
            return True
        if rule == 'handoff-missing':
            self.missed_at = self.attempt
        self.session.guard(text, self.who, note)
        return bool(rule)

    def _assistant(self, o, note):
        a = self.a
        a['model'] = a['model'] or get(o, 'message', 'model') or None
        a['cost'] += cost_tokens(get(o, 'message', 'usage'))
        for b in arr(get(o, 'message', 'content')):
            if get(b, 'type') == 'text' and _text(b.get('text')).strip():
                self._said(b['text'], note)
            elif get(b, 'type') == 'tool_use':
                a['toolCalls'] += 1
                self.names[b.get('id')] = b.get('name')
                self._tool(b.get('name') or '', b.get('input') if isinstance(b.get('input'), dict) else {}, note)

    def _said(self, text, note):
        self.last, self.a['statusRef'] = text, note('')

    def _tool(self, name, i, note):
        a, s = self.a, self.session
        if name == 'SubagentHandback':
            self._said(_text(i.get('message')), note)
        elif name == 'StructuredOutput':  # workflow agents: its `handoff` text and `status` field are the report
            a['structured'] = i.get('status') or None
            self._said(_text(i.get('handoff')) or dumps(i), note)
        elif name == 'Skill' and s.scan.own(_text(i.get('skill'))) is not None:
            s.s['skills'].append({'name': s.scan.own(i['skill']), 'who': self.who, **note(i['skill'])})
        elif name in SHELLS:
            s.shell(_text(i.get('command')), self.who, note)
        elif name in WRITERS:
            fp = _slashes(i.get('file_path'))
            if fp and not _NOT_CODE.search(fp) and '/.team/' not in fp:
                s.s['codeChanged'] = True
                a['files'].append(fp)
            s.team_write(fp, i, note(f'{name} {fp}'), [])
        if _is_setup(name, i):
            a['setups'].append(note(f'{name} {dumps(i)[:200]}'))

    def _user(self, o, note):
        a, c = self.a, get(o, 'message', 'content')
        if not a['toolCalls']:
            t = text_of(c)
            a['retest'] = a['retest'] or bool(re.search(r'QA mode:\s*retest', t, re.I))
            if not a['item']:  # the brief's `Item:` / `Story:` / `Ticket:` line ties the run to its item
                m = re.search(r'\bItem:\s*`?([a-z0-9][a-z0-9-]{0,47})\b', t) or re.search(r'\bStory:\s*`?([A-Z][A-Z0-9]{1,5})\b', t) or re.search(r'\bTicket:\s*`?([A-Z][A-Z0-9]{1,5})-T[0-9]+\b', t)
                a['item'] = m[1] if m else None
        if not o.get('isMeta') and (isinstance(c, str) or (isinstance(c, list) and c and all(get(b, 'type') == 'text' for b in c))):
            self.attempt += 1
        for b in arr(c):
            if get(b, 'type') != 'tool_result':
                continue
            t, tool = text_of(b.get('content')), self.names.get(b.get('tool_use_id')) or '?'
            if _REFUSED.search(t[:120]) and self._guard(t, note):
                continue
            if o.get('toolDenialKind') or re.search(r'permission (request )?(denied|aborted)|was denied', t[:160], re.I):
                a['denials'].append({'tool': tool, **note(t)})
            elif b.get('is_error'):
                a['toolErrors'].append({'tool': tool, **note(t)})

    def _handoff(self):
        a, t = self.a, self.last.strip()
        said, nexts = re.findall(r'-\s*Status:\s*([\w-]+)', t, _IA), re.findall(r'-\s*Next:\s*`?([\w-]+)', t, _IA)
        a['statusRaw'] = raw = said[-1].lower() if said else None
        if raw:
            a['status'] = raw if raw in STATUSES else 'non-standard'
        elif a['structured']:
            a['status'] = a['structured'] if a['structured'] in STATUSES else 'structured'
        else:
            a['status'] = 'none' if not t else 'structured' if t[0] in '{[' else 'missing'
        # The role a Next line hands to; an ID there (`CART-T3`) is a ticket, not a role.
        nxt = nexts[-1].lower() if nexts else ''
        a['next'] = nxt if re.match(r'[a-z-]+\Z', nxt) else None
        a['statusSnippet'] = snip(t[-SNIP:])


# ---- all sessions ----
def _released(s):
    return [v for v in s['pluginVersions'] if v != 'dev']


def _version_key(v):
    return [int(x) for x in v.split('.')]


def _version_start(since, root, cutoff):
    """When the audited version started: --since, else when its plugin.json was written (install or version bump)."""
    if ms(since) is not None:
        return ms(since), '--since'
    try:
        return os.stat(join(root, '.claude-plugin', 'plugin.json')).st_mtime * 1000, 'plugin.json mtime'
    except OSError:
        return cutoff, 'window start'


def _scan_all(scan, project, exclude_projects, exclude_session):
    out = []
    for name in sorted(os.listdir(scan.root)) if exists(scan.root) else []:
        folder, low = join(scan.root, name), name.lower()
        if not isdir(folder) or os.path.islink(folder) or (project and project.lower() not in low) or any(x.lower() in low for x in exclude_projects):
            continue
        for f in sorted(os.listdir(folder)):
            sid, file = f[:-6], join(folder, f)
            if not f.endswith('.jsonl') or sid == exclude_session:
                continue
            subs = _agent_files(join(folder, sid, 'subagents'))
            if max(os.stat(x).st_mtime for x in [file, *subs]) * 1000 >= scan.cutoff:
                out.append(Session(scan, name, sid, file, subs))
    return out


def _once(items, key):
    """The first of each key; an item without one always stays."""
    seen, out = set(), []
    for x in items:
        k = key(x)
        if k is None or k not in seen:
            out.append(x)
        seen.add(k)
    return out


def collect(root=None, now=None, days=DAYS['def'], since=None, project=None, exclude_projects=(), exclude_session=None, all_versions=False,
            include_dev=False, include_probes=False, plugin='technical-team', plugin_root=None, previous=None, notes=()):
    now = ms(now) if now else now_ms()
    cutoff, inv, notes = now - days * DAY, inventory(plugin_root or PLUGIN_ROOT), list(notes)
    scan = Scan(root or PROJECTS, cutoff, plugin, inv)
    version_since, source = _version_start(since, inv['root'], cutoff)
    scanned = _scan_all(scan, project, exclude_projects, exclude_session)
    # A copied or moved project keeps its transcripts: count one session once (same first entry).
    unique = _once(scanned, lambda x: x.s['firstUuid'])
    dev = [x for x in unique if x.s['dev'] and not include_dev]
    probes = [x for x in unique if x not in dev and x.s['probe'] and not include_probes]

    # Only the audited version: a released older version → out; no released version (dev, unknown) → by start time.
    def on_current(x):
        done = _released(x.s)
        return all_versions or (inv['version'] in done if done else (ms(x.s['start']) or 0) >= version_since)
    work = [x for x in unique if x not in dev and x not in probes]
    current, older = [x for x in work if on_current(x)], [x for x in work if not on_current(x)]
    # A session on a version above the audited root is not older: say so, never drop it silently.
    newer = [x for x in older if any(_version_key(v) > _version_key(inv['version']) for v in _released(x.s))] if inv['version'] else []
    if newer:
        top = max((v for x in newer for v in _released(x.s)), key=_version_key)
        notes.append(f"{len(newer)} sessions ran {top}, newer than --plugin-root {inv['version']}: rerun with --plugin-root at the {top} cache path")
    used = [x for x in current if x.s['usesPlugin']]
    # A forked or resumed session repeats its parent's prompts: count each (time, text) once.
    seen, repeated = set(), 0
    for x in current:
        keep = []
        for p in x.s['prompts']:
            key = p['ts'], p['text'][:200]
            repeated += key in seen
            keep += [] if key in seen else [p]
            seen.add(key)
        x.s['prompts'] = keep
    refs = lambda xs: [x.s['ref'] for x in xs]
    meta = {
        'generated': iso(now), 'days': days, 'from': iso(cutoff), 'root': '~/.claude/projects', 'plugin': plugin, 'pluginVersion': inv['version'], 'pluginRoot': inv['root'],
        'scanned': len(scanned), 'copiesMerged': len(scanned) - len(unique), 'devSessionsExcluded': len(dev), 'probeSessionsExcluded': len(probes), 'olderVersionSessionsExcluded': len(older),
        'versionSince': iso(version_since), 'versionSinceSource': source, 'allVersions': bool(all_versions), 'workSessions': len(current), 'pluginSessions': len(used), 'duplicatePrompts': repeated, 'notes': notes}
    return {'meta': meta, 'inventory': inv, 'sessions': [x.s for x in used], 'signals': signals(used, inv, scan, [x.s for x in current]), 'previous': previous,
            'excluded': {'dev': refs(dev), 'probes': refs(probes), 'olderVersions': refs(older)}}


def _board_drift(sessions):
    """Board drift now, per project the plugin sessions ran in (a snapshot at mining time, not at each session's end)."""
    out = []
    for cwd in uniq(s['cwd'] for s in sessions if s['cwd']):
        team = join(cwd, '.team')
        if exists(join(team, 'items')) or exists(join(team, 'TASKS.md')):
            try:
                out.append({'project': '/'.join(re.split(r'[\\/]', cwd)[-2:]), 'problems': drift_team(team)})
            except Exception:
                pass  # unreadable: skip
    return out


# ---- per item ----
ESCAPE_DAYS = 14


def _session_of(ref):
    return re.sub(r'\.jsonl\Z', '', re.sub(r'/subagents/.*\Z', '', _text(ref).split(':L')[0]))


def _escapes_by_file(items):
    """An inference: a fix item whose files overlap an item that ended ≤14 days before it started."""
    out = []
    for fx in items:
        begun = [ms(t) for t in (get(fx, 'state', 'ts'), fx['end']) if t]
        if fx['pipeline'] != 'fix' or not fx['files'] or not begun:
            continue
        near = lambda o: o is not fx and o['end'] and 0 < min(begun) - ms(o['end']) <= ESCAPE_DAYS * DAY and set(o['files']) & set(fx['files'])
        hit = next((o for o in items if near(o)), None)
        if hit:
            out.append({'fix': fx['slug'], 'from': hit['slug']})
    return out


def item_metrics(sessions, scan):
    """Per item (the brief's `Item:` line ties an agent run; a lead turn that wrote items/<slug>.json ties the lead's
    cost of that turn, split between the items it wrote). Minutes = active lead time + each run's active time
    (parallel runs add up). Findings come from the last full write of the item JSON in the window."""
    items, escapes = {}, []

    def item(slug, s):
        it = items.setdefault(slug, {'slug': slug, 'sessions': [], 'versions': [], 'leadCost': 0, 'agentCost': 0, 'seconds': 0, 'runs': 0, 'files': [], 'state': None, 'end': None})
        it['sessions'].append(s['ref'])
        it['versions'] += s['pluginVersions']
        return it
    for x in sessions:
        s = x.s
        for t in s['turns']:
            for slug in t['items']:
                it = item(slug, s)
                it['leadCost'] += t['cost'] / len(t['items'])
                it['seconds'] += _active_seconds(t['times']) / len(t['items'])
        for a in s['agents']:
            if a['item'] and scan.own(a['type'] or '') is not None:
                it = item(a['item'], s)
                it['agentCost'] += a['cost']
                it['seconds'] += a['durationS']
                it['runs'] += 1
                it['files'] += a['files']
                it['end'] = max(it['end'] or '', a['end'] or '') or None
        for slug, state in x.item_states.items():
            it = item(slug, s)
            if not it['state'] or (state['ts'] or '') >= (it['state']['ts'] or ''):
                it['state'] = state
        escapes += s['escapes']
    rows = [{**it, 'sessions': uniq(it['sessions']), 'versions': sorted(set(it['versions'])), 'files': uniq(it['files']), 'cost': js_round(it['leadCost'] + it['agentCost']), 'leadCost': js_round(it['leadCost']), 'agentCost': js_round(it['agentCost']),
             'minutes': fixed(it['seconds'] / 60, 1), **{k: get(it, 'state', k) or None for k in ('pipeline', 'tier', 'status')}} for it in items.values()]
    findings = [f for it in rows for f in arr(get(it, 'state', 'findings')) if isinstance(f, dict)]
    blocking = [f.get('by') for f in findings if f.get('blocking')]
    # Hard escapes: issues marked `escaped: <KEY>` (one per project and issue ID; the last mark counts).
    hard = list({(_session_of(e['ref']).split('/')[0], e['id']): e for e in escapes}.values())
    by_file = _escapes_by_file(rows)
    by_version = [{'version': v, 'items': len(xs), 'sessions': len({r for x in xs for r in x['sessions']}), 'medianCost': js_round(median(x['cost'] for x in xs)), 'medianMinutes': fixed(median(x['minutes'] for x in xs), 1)}
                  for v, xs in _group(rows, lambda x: ' '.join(x['versions']) or '?').items()]
    metrics = {
        'items': len(rows), 'itemsWithState': len([x for x in rows if x['state']]), 'bashItemWrites': sum(len(x.s['bashItemWrites']) for x in sessions),
        'tokensPerItem': js_round(median(x['cost'] for x in rows)), 'minutesPerItem': fixed(median(x['minutes'] for x in rows), 1),
        'blockingQa': blocking.count('qa'), 'blockingReview': blocking.count('code-reviewer'), 'blockingSecurity': blocking.count('security'), 'blockingDba': blocking.count('dba'),
        'reopenRatePct': pct(len([f for f in findings if (f.get('reopened') or 0) > 0]), len(findings)), 'escapedBugs': len(hard), 'escapedBugsByFile': len(by_file)}
    return {'list': rows, 'byVersion': by_version, 'escapes': hard, 'escapesByFile': by_file}, metrics


# ---- signals ----
class Signals:
    """The signals, each with its evidence: `add` shows the last 3 of all its occurrences."""

    def __init__(self):
        self.list = []

    def add(self, sid, kind, component, action, summary, metric, every, shown=None):
        """every = each occurrence behind the signal; shown = the evidence when it is not the last three of them."""
        shown = every[-3:] if shown is None else shown
        self.list.append({'id': sid, 'kind': kind, 'component': component, 'action': action, 'summary': summary, 'metric': metric, 'sessions': len({_session_of(e['ref']) for e in every}), 'total': len(every), 'evidence': shown})


def _slug(s):
    return re.sub(r'\W+', '-', s, flags=re.A)


def _all(sessions, key):
    return [x for s in sessions for x in s[key]]


def _usage_signals(out, sessions, agents, inv):
    """Usage and unused components → (usage, never used)."""
    use, last = {k: {} for k in ('agents', 'commands', 'skills', 'workflows')}, {}

    def used(kind, name, e):
        _bump(use[kind], name)
        last[kind, name] = e
    for s in sessions:
        for kind in ('commands', 'skills', 'workflows'):
            for x in s[kind]:
                used(kind, x['name'], x)
    for a in agents:
        used('agents', a['role'], {'ref': a['ref'], 'ts': a['start'], 'snippet': a['description']})
    never = []
    for kind, m in use.items():
        unused = [n for n in inv[kind] if n not in m and n != 'team-orchestrator']
        never += [f'{kind}/{n}' for n in unused]
        if unused and len(sessions) >= MIN_SESSIONS_FOR_UNUSED:
            out.add(f'unused-{kind}', 'unused', ', '.join(f'{kind}/{n}' for n in unused), 'remove|merge|edit-description', f"{len(unused)} {kind} never used in {len(sessions)} plugin sessions: {', '.join(unused)}",
                    {'unused': unused, 'sessions': len(sessions)}, [])
        unknown = {n: k for n, k in m.items() if n not in inv[kind]}
        if unknown:
            out.add(f'unknown-{kind}', 'unknown', kind, 'discount-evidence|docs', f"{kind} used but not shipped in {inv['version'] or 'this version'} (older version, renamed or removed): {', '.join(f'{n} {k}×' for n, k in unknown.items())}",
                    unknown, [last[kind, n] for n in list(unknown)[:3]])
    return {k: dict(_most(m)) for k, m in use.items()}, never


def _prompt_signals(out, prompts, corrections):
    """Work inventory (every prompt of the work sessions, plugin or not, by type), corrections, repeats, long prompts and pastes."""
    in_sessions = lambda ps: len({p['session'] for p in ps})
    rows = sorted(({'type': t, 'prompts': len(ps), 'withTeam': len([p for p in ps if p['withTeam']]), 'sessions': in_sessions(ps), 'example': {k: ps[-1][k] for k in ('ref', 'snippet')}} for t, ps in _group(prompts, lambda p: p['type']).items()), key=lambda r: -r['prompts'])
    for r in rows:
        alone = r['prompts'] - r['withTeam']
        if r['type'] not in ('question', 'other') and alone >= 3:
            out.add(f"by-hand-{r['type']}", 'work-by-hand', 'commands|agents', 'edit-description|add', f"{alone} of {r['prompts']} \"{r['type']}\" prompts ran without the team", r, [p for p in prompts if p['type'] == r['type'] and not p['withTeam']])
    # Corrections right after a team piece ran, by actor.
    for actor, xs in _group(corrections, lambda c: c['actor']).items():
        if len(xs) >= 2:
            out.add(f'corrections-{_slug(actor)}', 'correction', re.sub(r'^(agent|command|workflow|skill):', r'\1s/', actor), 'edit', f'{len(xs)} corrections right after {actor}', {'count': len(xs)}, xs)
    # The same instruction in ≥3 sessions; the same opening in ≥3 sessions; long prompts; pastes and pasted handoffs.
    plain = [p for p in prompts if p['len'] and p['len'] < LONG_PROMPT and not p['withTeam']]
    same = [(k, ps) for k, ps in _group(plain, lambda p: prompt_key(p['text'])).items() if len(k) >= 12 and in_sessions(ps) >= 3]
    for k, ps in same[:5]:
        out.add(f'repeated-{_slug(k[:24])}', 'repeated-instruction', 'skills|agents|CLAUDE.md', 'add-rule|edit', f'the same instruction in {in_sessions(ps)} sessions: "{snip(k, 60)}"', {'count': len(ps)}, ps)
    alike = [(k, ps) for k, ps in _group(plain, lambda p: _opening(p['text'])).items() if len(k.split(' ')) == 4 and len(ps) >= 4 and in_sessions(ps) >= 3]
    for k, ps in alike[:5]:
        out.add(f'opening-{_slug(k)[:24]}', 'similar-opening', 'commands', 'add-command|edit', f'{len(ps)} prompts open with "{k}" in {in_sessions(ps)} sessions', {'count': len(ps)}, ps)
    pasted = lambda p: p.get('handoffPaste')
    long = [p for p in prompts if LONG_PROMPT <= p['len'] < LARGE_PASTE and not pasted(p)]
    if len(long) >= 3:
        out.add('long-prompts', 'long-prompt', 'commands|skills', 'add-command|add-reference', f'{len(long)} long prompts ({LONG_PROMPT}+ chars) written from scratch', {'count': len(long)}, long)
    pastes = [p for p in prompts if pasted(p) or p['len'] >= LARGE_PASTE]
    if pastes:
        blocks = len([p for p in pastes if pasted(p)])
        out.add('manual-handoffs', 'manual-handoff', 'agents/team-orchestrator|workflows', 'edit', f'{blocks} pasted Handoff blocks, {len(pastes) - blocks} large pastes', {'count': len(pastes)}, pastes)
    return rows, len(long)


def _cost_signals(out, by_role, inv):
    """Cost and time per agent type; a signal only for the agents this version ships."""
    total, rows = sum(a['cost'] for xs in by_role.values() for a in xs) or 1, []
    for role, xs in by_role.items():
        cost, avg = sum(a['cost'] for a in xs), lambda ns: js_round(sum(ns) / len(xs))
        rows.append({'type': role, 'calls': len(xs), 'models': uniq(a['model'] for a in xs if a['model']), 'costTokens': cost, 'share': js_round(100 * cost / total), 'avgCost': avg([cost]),
                     'avgDurationS': avg(a['durationS'] for a in xs), 'avgToolCalls': avg(a['toolCalls'] for a in xs)})
    rows.sort(key=lambda c: -c['costTokens'])
    for c in rows:
        if c['share'] >= 30 and c['calls'] >= 3 and c['type'] in inv['agents']:
            runs = sorted(by_role[c['type']], key=lambda a: a['cost'])[-3:]
            out.add(f"cost-{c['type']}", 'cost', f"agents/{c['type']}", 'edit|model', f"{c['type']}: {c['share']}% of specialist cost ({c['calls']} calls, avg {c['avgCost']} cost-tokens, {c['avgDurationS']}s, models {', '.join(c['models'])})", c,
                    [{'ref': a['ref'], 'ts': a['start'], 'snippet': f"{a['cost']} cost-tokens · {a['description']}"} for a in runs])
    return rows


def _health_signals(out, shipped, bad_next):
    """Sub-agent health per shipped type: handoff status, non-standard Status, Next naming no agent, tool errors, denials."""
    rows = []
    said = lambda xs: [{**(a['statusRef'] or {'ref': a['ref']}), 'snippet': a['statusSnippet']} for a in xs][-3:]
    for role, xs in shipped.items():
        where, bad = f'agents/{role}', [a for a in xs if bad_next(a)]
        ended = {st: [a for a in xs if a['status'] == st] for st in ('done', 'blocked', 'needs-input', 'missing', 'non-standard', 'structured', 'none')}
        rows.append({'type': role, 'runs': len(xs), **{st: len(hit) for st, hit in ended.items()}, 'invalidNext': len(bad), 'toolErrors': len(_all(xs, 'toolErrors')), 'denials': len(_all(xs, 'denials'))})
        for st in ('blocked', 'needs-input', 'missing', 'non-standard'):
            hit = ended[st]
            if len(hit) >= 2 or (hit and (st == 'non-standard' or len(hit) / len(xs) >= 0.25)):
                raw = f" ({', '.join(uniq(a['statusRaw'] for a in hit))})" if st == 'non-standard' else ''
                out.add(f'handoff-{st}-{role}', 'handoff', where, 'edit', f'{role}: {len(hit)}/{len(xs)} runs ended {st}{raw}', {'count': len(hit), 'of': len(xs)}, said(hit))
        if bad:
            out.add(f'invalid-next-{role}', 'handoff', where, 'edit', f"{role}: Next names no agent ({', '.join(uniq(a['next'] for a in bad))}) in {len(bad)} runs", {'count': len(bad)}, said(bad))
        for kind, key in (('tool-errors', 'toolErrors'), ('denials', 'denials')):
            every, tools = _all(xs, key), {}
            for e in every:
                _bump(tools, e['tool'])
            if len(every) >= 3:
                out.add(f'{kind}-{role}', kind, where, 'disallowedTools|prompt' if kind == 'denials' else 'prompt|skill', f"{role}: {len(every)} {kind} in {len(xs)} runs ({', '.join(f'{t} {k}' for t, k in _most(tools)[:3])})", {'count': len(every), 'runs': len(xs)}, every)
    return rows


def _brief_stats(xs):
    sizes = [b['briefChars'] for b in xs]
    return {'briefs': len(xs), 'avgChars': js_round(sum(sizes) / len(xs)) if xs else 0, 'maxChars': max([0, *sizes])}


def _flow_signals(out, sessions, short, qa_runs):
    """How the runs went: repeated setups, guard firings, hook errors, re-spawns, the orchestrator doing a specialist's work, other agents."""
    # Repeated setup per qa run: sign-ins, OTPs and storage wipes; a retest that signs in more than once rebuilt what it should reuse.
    retests = [a for a in qa_runs if a['retest']]
    again = [a for a in retests if len(a['setups']) > 1]
    if again:
        out.add('qa-repeated-setup', 'repeated-setup', 'agents/team-qa|skills/test-process', 'edit', f"{len(again)} qa retests signed in or wiped storage more than once ({', '.join(str(len(a['setups'])) for a in again)} setups)", {'count': len(again), 'of': len(retests)}, _all(again, 'setups'))
    for (rule, who), xs in _group(_all(sessions, 'guard'), lambda g: (g['rule'], short(g['who']))).items():
        out.add(f'guard-{rule}-{who}', 'guard', f'hooks/guard.py ({rule}) · agents/{who}', 'edit-prompt' if len(xs) >= 3 else 'watch', f'guard {rule} fired {len(xs)}× for {who}', {'count': len(xs)}, xs)
    errors = _all(sessions, 'hookErrors')
    if errors:
        out.add('hook-errors', 'hook-error', 'hooks', 'check', f"{len(errors)} hook errors (any hook, not only this plugin's)", {'count': len(errors)}, errors)
    # Re-spawns of one type in a session (fix rounds, retries).
    for s in sessions:
        for kind, xs in _group(s['spawns'], lambda x: short(x['type'])).items():
            if len(xs) >= 4:
                out.add(f"respawn-{kind}-{s['id'][:8]}", 'respawn', f'agents/{kind}', 'brief|qa-loop', f'{kind} spawned {len(xs)}× directly in one session', {'count': len(xs)}, xs)
    edits = _all(sessions, 'leadEdits')
    if len(edits) >= 3:
        out.add('orchestrator-edits', 'orchestrator-work', 'agents/team-orchestrator', 'edit|add-agent', f"the main session edited {len(edits)} non-.team files itself in plugin sessions ({', '.join(uniq(e['file'] for e in edits)[:4])})", {'count': len(edits)}, edits)
    for kind, xs in _group(_all(sessions, 'otherAgents'), lambda x: x['type']).items():
        if len(xs) >= 2:
            out.add(f'other-agent-{kind}', 'roster-gap', 'agents', 'add-agent|edit-orchestrator', f'{kind} (not a team agent) spawned {len(xs)}× in plugin sessions', {'count': len(xs)}, xs)


def _session_signals(out, sessions, short):
    """Skipped steps, repeated shell commands, interrupts, compactions, API errors → the share of code-changing sessions with a skipped step."""
    changed = [s for s in sessions if s['codeChanged']]
    skipped = [s for s in changed if not s['tested'] or not s['reviewed']]
    share, yes = pct(len(skipped), len(changed)), lambda v: 'true' if v else 'false'
    if share > 30:
        out.add('skipped-steps', 'skipped-step', 'skills/run-kit|commands', 'edit', f"{len(skipped)}/{len(changed)} code-changing plugin sessions without tests ({len([s for s in skipped if not s['tested']])}) or review ({len([s for s in skipped if not s['reviewed']])})",
                {'count': len(skipped), 'of': len(changed)}, [{'ref': s['ref'], 'ts': s['start'], 'snippet': f"tested {yes(s['tested'])} · reviewed {yes(s['reviewed'])}"} for s in skipped][-3:])
    # Repeated shell commands (candidate hook or tool).
    for key, xs in sorted(_group(_all(sessions, 'bash'), lambda b: b['key']).items(), key=lambda kv: -len(kv[1]))[:6]:
        n = len({_session_of(b['ref']) for b in xs})
        if len(xs) >= 5 and n >= 2:
            out.add(f'bash-{_slug(key)}', 'repeated-command', 'hooks|tools|skills', 'add-tool|add-hook', f"`{key}` run {len(xs)}× in {n} sessions by {', '.join(uniq(short(b['who']) for b in xs)[:4])}", {'count': len(xs)}, xs)
    stops, compactions, api = (_all(sessions, k) for k in ('interrupts', 'compactions', 'apiErrors'))
    if len(stops) >= 2:
        out.add('interrupts', 'friction', 'commands|agents/team-orchestrator', 'review', f'user interrupted {len(stops)}× in plugin sessions', {'count': len(stops)}, stops)
    if compactions:
        out.add('compactions', 'context', 'agents/team-orchestrator|skills/run-kit', 'shrink-context', f"{len(compactions)} compactions in {len([s for s in sessions if s['compactions']])} plugin sessions", {'count': len(compactions)}, compactions)
    if api:
        out.add('api-errors', 'environment', '-', 'none', f'{len(api)} API errors (limits, network): not a plugin defect', {'count': len(api)}, api)
    return share


def signals(used, inv, scan, work):
    """used = the plugin sessions (Session), work = the records of every session on the audited version."""
    out, sessions = Signals(), [x.s for x in used]
    short = lambda t: _text(t or '?').replace(scan.prefix, '', 1)
    agents = [{**a, 'role': short(a['type'])} for a in _all(sessions, 'agents') if scan.own(a['type'] or '') is not None]
    valid_next = {'user', 'orchestrator', 'none', 'lead', *inv['agents'], *[re.sub(r'^team-', '', x) for x in inv['agents']]}
    bad_next = lambda a: bool(a['next']) and a['next'] not in valid_next
    prompts, corrections = [{**p, 'session': s['ref']} for s in work for p in s['prompts']], _all(work, 'corrections')

    usage, never = _usage_signals(out, sessions, agents, inv)
    rows, long = _prompt_signals(out, prompts, corrections)
    by_role = _group(agents, lambda a: a['role'])
    cost = _cost_signals(out, by_role, inv)
    health = _health_signals(out, {r: xs for r, xs in by_role.items() if r in inv['agents']}, bad_next)
    # Brief size per role: the `prompt` the main session wrote when it spawned a specialist.
    spawns, qa_runs = _all(sessions, 'spawns'), [a for a in agents if a['role'] == 'team-qa']
    briefs = {'all': _brief_stats(spawns), 'byRole': sorted(({'type': r, **_brief_stats(xs)} for r, xs in _group(spawns, lambda b: short(b['type'])).items()), key=lambda b: -b['avgChars'])}
    _flow_signals(out, sessions, short, qa_runs)
    skipped = _session_signals(out, sessions, short)

    items, item_numbers = item_metrics(used, scan)
    board = _board_drift(sessions)
    # Adoption since the plugin's first use in the window, and the follow-up metrics (same command, re-measure later).
    first = min((s['start'] for s in sessions if s['start']), default=None)
    since = [p for p in prompts if p['ts'] and p['ts'] >= first] if first else []
    adoption = {'firstUse': first, 'prompts': len(since), 'withTeam': len([p for p in since if p['withTeam']]), 'sessions': len({p['session'] for p in since}), 'pluginSessions': len(sessions)}
    runs = [a for a in agents if a['role'] in inv['agents']]
    per = lambda n, xs: fixed(n / len(xs), 2) if xs else 0
    metrics = {
        'promptsWithTeamPct': pct(adoption['withTeam'], adoption['prompts']), 'correctionsPerAgentRun': per(len([c for c in corrections if c['actor'].startswith('agent:')]), runs), 'longPrompts': long, 'neverUsed': len(never), 'skippedStepPct': skipped,
        'handoffCompliancePct': pct(len([a for a in runs if a['status'] in STATUSES]), len(runs)), 'invalidNext': len([a for a in runs if bad_next(a)]), 'qaSetupsPerRun': per(len(_all(qa_runs, 'setups')), qa_runs),
        'toolErrorsPerRun': per(len(_all(runs, 'toolErrors')), runs), 'briefCharsAvg': briefs['all']['avgChars'], 'leadContextMax': max([0, *[s['leadContextMax'] for s in sessions]]), 'compactions': len(_all(sessions, 'compactions')),
        **item_numbers, 'boardDrift': sum(len(b['problems']) for b in board)}
    unknown, released = [s for s in sessions if not s['pluginVersions']], [s for s in sessions if _released(s)]
    versions = {'current': inv['version'], 'released': len(released), 'dev': len(sessions) - len(released) - len(unknown), 'unknown': len(unknown)}
    return {'items': items, 'usage': usage, 'neverUsed': never, 'inventory': rows, 'health': health, 'cost': cost, 'briefChars': briefs, 'adoption': adoption, 'metrics': metrics, 'versions': versions, 'board': board, 'list': out.list}


# ---- digest.md ----
_ORDER = ['correction', 'work-by-hand', 'repeated-instruction', 'similar-opening', 'long-prompt', 'manual-handoff', 'skipped-step', 'guard', 'handoff', 'denials', 'tool-errors', 'respawn', 'orchestrator-work', 'roster-gap',
          'repeated-command', 'cost', 'context', 'friction', 'unused', 'unknown', 'version', 'hook-error', 'environment']


def _table(head, rows):
    return ['', f"| {' | '.join(head)} |", '|' + '---|' * len(head), *[f"| {' | '.join(map(str, r))} |" for r in rows]]


def _head_lines(meta, sg):
    v = sg['versions']
    L = [f"# Retrospect digest — {meta['plugin']} {meta['pluginVersion'] or ''}", '',
         f"Window: last {meta['days']} days ({meta['from'][:10]} → {meta['generated'][:10]}) · transcripts scanned {meta['scanned']} · work sessions {meta['workSessions']} · plugin sessions {meta['pluginSessions']}",
         f"Excluded: plugin-repo sessions {meta['devSessionsExcluded']} · probe sessions {meta['probeSessionsExcluded']} (run from a scratchpad, or < {PROBE_COST} cost-tokens with ≤1 agent run and no command) · copied sessions {meta['copiesMerged']} · duplicate prompts {meta['duplicatePrompts']}",
         'Versions: all (--all-versions)' if meta['allVersions'] else f"Version: {v['current']} only, since {meta['versionSince'][:10]} ({meta['versionSinceSource']}) · older-version sessions excluded {meta['olderVersionSessionsExcluded']} · kept: released {v['released']}, working copy {v['dev']}, unknown {v['unknown']}"]
    L += [f'Note: {n}' for n in meta['notes']]
    if meta['pluginSessions'] < 10:
        L.append('Note: fewer than 10 plugin sessions — every conclusion is low confidence.')
    return [*L, '', 'Every count is a keyword heuristic: `python3 retro_miner.py --show <ref>` before citing it. Refs are `<project>/<session>.jsonl:L<line>` under ~/.claude/projects. Cost-tokens = input + 1.25×cache write + 0.1×cache read + 5×output.', '']


def _metric_lines(meta, sg, prev):
    # An empty sample compares with nothing: no Δ against zeros.
    prev = prev if meta['pluginSessions'] else None
    L = [] if meta['pluginSessions'] else [f"No plugin sessions on {meta['pluginVersion']} in the window: nothing to audit or compare yet.", '']
    if prev:
        L.append(f"## Follow-up metrics — vs last retro {prev['date']} ({prev['version']})")
        rows = []
        for k, v in sg['metrics'].items():
            was = get(prev, 'metrics', k)
            rows.append((k, '–' if was is None else was, v, fixed(v - was, 2) if isinstance(was, (int, float)) else '–'))
        L += _table(['Metric', 'Last', 'Now', 'Δ'], rows)
    else:
        L += ['## Follow-up metrics — no earlier retro next to --out', *_table(['Metric', 'Now'], sg['metrics'].items())]
    items, first = sg['items'], sg['adoption']
    L += ['', f"Items: {len(items['list'])} (tokensPerItem and minutesPerItem are medians; cost = orchestrator turns that wrote the item + runs whose brief names it) · escapedBugs = issues marked `escaped: <KEY>` on the board; "
          f"escapedBugsByFile is an inference (a fix item touching files of an item closed ≤{ESCAPE_DAYS} days before) · boardDrift = `team_state.py drift` problems in each project's .team/ at mining time"]
    if items['byVersion']:
        L += _table(['Plugin version(s)', 'Items', 'Sessions', 'Median cost-tokens', 'Median minutes'], [(v['version'], v['items'], v['sessions'], v['medianCost'], v['medianMinutes']) for v in items['byVersion']])
    for b in sg.get('board') or []:
        L += ['', f"Board {b['project']}: {'; '.join(p['file'] + (':' + str(p['line']) if p.get('line') else '') + ' ' + p['kind'] + ' — ' + p['text'] for p in b['problems']) or 'in sync'}"]
    L += [f"- escape (inference): fix {e['fix']} touches files of {e['from']}" for e in items['escapesByFile']]
    return [*L, '', f"Adoption: first use {(first['firstUse'] or '–')[:10]} · {first['withTeam']}/{first['prompts']} prompts in {first['sessions']} sessions used the team since then", '']


def render_digest(d):
    meta, sg, sessions = d['meta'], d['signals'], d['sessions']
    cell = lambda s: s.replace('|', '/')
    L = [*_head_lines(meta, sg), *_metric_lines(meta, sg, d.get('previous'))]
    L += ['## Work inventory (all work sessions)', *_table(['Type', 'Prompts', 'With team', 'Sessions', 'Example'], [(r['type'], r['prompts'], r['withTeam'], r['sessions'], f"`{r['example']['ref']}` {cell(r['example']['snippet'][:80])}") for r in sg['inventory']])]
    more = f' (showing {LIST} of {len(sessions)}; digest.json has all)' if len(sessions) > LIST else ''
    L += ['', f'## Sessions{more}', *_table(['Session', 'Start', 'Entry', 'Plugin ver', 'Commands', 'Agent runs', 'Orch. ctx max', 'Orch. cost-tokens'],
          [(s['ref'], (s['start'] or '')[:16], s['entrypoint'] or '', ' '.join(s['pluginVersions']) or '?', ' '.join(c['name'] for c in s['commands']) or '-', len(s['agents']), s['leadContextMax'], s['leadCost']) for s in sessions[-LIST:]])]
    L += ['', '## Usage', '', *[f"- {k}: {', '.join(f'{n} {c}' for n, c in m.items()) or 'none'}" for k, m in sg['usage'].items()], f"- never used: {', '.join(sg['neverUsed']) or 'none'}"]
    L += ['', '## Sub-agent health (agents this version ships)', *_table(['Agent', 'Runs', 'done', 'blocked', 'needs-input', 'missing', 'non-standard', 'structured/none', 'invalid Next', 'tool errors', 'denials'],
          [(h['type'], h['runs'], h['done'], h['blocked'], h['needs-input'], h['missing'], h['non-standard'], h['structured'] + h['none'], h['invalidNext'], h['toolErrors'], h['denials']) for h in sg['health']])]
    L += ['', '## Cost per specialist', *_table(['Agent', 'Calls', 'Models', 'Share', 'Avg cost-tokens', 'Avg s', 'Avg tool calls'], [(c['type'], c['calls'], ' '.join(c['models']), f"{c['share']}%", c['avgCost'], c['avgDurationS'], c['avgToolCalls']) for c in sg['cost']])]
    b = sg['briefChars']['all']
    L += ['', f"## Brief size per specialist (all: {b['briefs']} briefs, avg {b['avgChars']}, max {b['maxChars']} chars)", *_table(['Agent', 'Briefs', 'Avg chars', 'Max chars'], [(b['type'], b['briefs'], b['avgChars'], b['maxChars']) for b in sg['briefChars']['byRole']])]
    L += ['', '## Definitions', '', ' · '.join(f"{x['file']} {x['words']}w" for x in d['inventory']['definitions'])]
    L += ['', f"## Signals ({len(sg['list'])})", '']
    for x in sorted(sg['list'], key=lambda x: _ORDER.index(x['kind']) if x['kind'] in _ORDER else -1):
        more = f" · showing {len(x['evidence'])} of {x['total']}" if x['total'] > len(x['evidence']) else ''
        L += [f"### {x['id']} — {x['kind']}", f"- {x['summary']}", f"- Component: {x['component']} · suggested action: {x['action']} · sessions: {x['sessions']}{more}"]
        L += [f"  - `{e['ref']}`{' @' + e['ts'][:16] if e.get('ts') else ''}{' — ' + cell(e['snippet']) if e.get('snippet') else ''}" for e in x['evidence']]
    return '\n'.join(L) + '\n'


# ---- one evidence item ----
def _entry_text(o):
    c, attachment = get(o, 'message', 'content'), o.get('attachment')
    if isinstance(c, str):
        return c
    if not isinstance(c, list):
        return f"[{get(attachment, 'type')}] {dumps(attachment)}" if attachment else _text(o.get('subtype'))

    def one(b):
        kind = get(b, 'type')
        if kind == 'tool_use':
            return f"[{b.get('name')}] {dumps(b.get('input'))}"
        if kind == 'tool_result':
            return f"[result{' error' if b.get('is_error') else ''}] {text_of(b.get('content'))}"
        return '' if kind == 'thinking' else _text(get(b, 'text'))
    return ' · '.join(filter(None, map(one, c)))


def show(ref, root=None, radius=4):
    """The context of one evidence item: ±radius entries around the line, one summarized line each, redacted."""
    root, m = root or PROJECTS, re.match(r'(.+\.jsonl):L([0-9]+)\Z', ref)
    if not m:
        return f'not a ref: {ref} (want <project>/<session>.jsonl:L<n>)'
    file, at, out = abspath(join(root, m[1])), int(m[2]), []
    if not file.startswith(abspath(root) + os.sep):
        return f'outside {root}: {ref}'
    if not exists(file):
        return f'cannot read {m[1]}'
    for n, o, _ in _entries(file):
        body = snip(_entry_text(o), 400) if abs(n - at) <= radius else ''
        if body:
            when = f" @{o['timestamp'][:16]}" if o.get('timestamp') else ''
            out.append(f"{'▶' if n == at else ' '} L{n} {o.get('type')}{when}: {body}")
    return '\n'.join(out)


# ---- the digests of earlier retros ----
def _retro_dir(out):
    """<retrospect dir> of <retrospect dir>/<date>/evidence, or None for any other folder."""
    d = abspath(out)
    return dirname(dirname(d)) if os.path.basename(d) == 'evidence' else None


def _digest_in(folder):
    try:
        return json.loads(_slurp(join(folder, 'digest.json')))
    except ValueError:
        return None  # none, or unreadable


def previous_digest(out):
    """The latest earlier digest beside this run: <retrospect dir>/<date>/evidence/digest.json, other than <out> itself."""
    retro, best = _retro_dir(out), None
    if not retro:
        return None
    for day in sorted(os.listdir(retro)) if exists(retro) else []:
        folder = join(retro, day, 'evidence')
        j = _digest_in(folder) if folder != abspath(out) else None
        at = get(j, 'meta', 'generated') or ''
        if j and (not best or at > best['generated']):
            best = {'generated': at, 'date': day, 'version': get(j, 'meta', 'pluginVersion') or '?', 'metrics': get(j, 'signals', 'metrics') or {}}
    # A second run on the same day: what the first one was compared with, its folder is gone by now.
    return best or get(_digest_in(abspath(out)), 'previous') or None


def prune_digests(out):
    """The digest just written holds the last one's metrics, so the earlier ones go; the drafts and changes.md the user picked stay."""
    retro, gone = _retro_dir(out), []
    for day in sorted(os.listdir(retro)) if retro else []:
        old = join(retro, day, 'evidence')
        if not re.match(r'[0-9]{4}-[0-9]{2}-[0-9]{2}\Z', day) or old == abspath(out) or not exists(old):
            continue
        for f in ('digest.json', 'digest.md'):
            if exists(join(old, f)):
                os.unlink(join(old, f))
        for x in (old, join(retro, day)):
            try:
                os.rmdir(x)
            except OSError:
                pass  # holds something else: keep
        gone.append(day)
    return gone


# ---- command line ----
_VALUES = {'--out': 'out', '--project': 'project', '--exclude-session': 'exclude_session', '--root': 'root', '--plugin': 'plugin', '--plugin-root': 'plugin_root', '--now': 'now', '--since': 'since', '--show': 'show'}
_FLAGS = {'--include-dev': 'include_dev', '--include-probes': 'include_probes', '--all-versions': 'all_versions'}


def _number(v, default):
    try:
        x = float(v)
        return x if math.isfinite(x) else default
    except (TypeError, ValueError):
        return default


def parse_args(argv):
    """The options of `collect`, plus out, show and radius."""
    o, days, todo = {'notes': [], 'exclude_projects': []}, DAYS['def'], list(argv)
    value = lambda: todo.pop(0) if todo else None
    while todo:
        a = todo.pop(0)
        if a == '--days' or re.match(r'[0-9]+\Z', a):
            days = _number(value() if a == '--days' else a, DAYS['def'])
        elif a == '--exclude-project':
            o['exclude_projects'].append(value() or '')
        elif a == '--radius':
            o['radius'] = int(_number(value(), 4))
        elif a.startswith('--show='):
            o['show'] = a[7:]
        elif a in _VALUES:
            o[_VALUES[a]] = value()
        elif a in _FLAGS:
            o[_FLAGS[a]] = True
    o['days'] = min(DAYS['max'], max(DAYS['min'], js_round(days)))
    if o['days'] != days:
        o['notes'].append(f"--days {days:g} clamped to {o['days']} (range {DAYS['min']}–{DAYS['max']})")
    if '${' in (o.get('exclude_session') or ''):
        del o['exclude_session']  # unsubstituted placeholder
    return o


def _write(f, text):
    with open(f, 'w', encoding='utf-8', errors='replace', newline='') as h:
        h.write(text)


def main(argv):
    utf8_stdio()
    o = parse_args(argv)
    ref, out, radius = o.pop('show', None), o.pop('out', None), o.pop('radius', 4)
    if ref:
        print(show(ref, o.get('root'), radius))
        return 0
    out = out or join(tempfile.gettempdir(), f"{o.get('plugin') or 'technical-team'}-retrospect")
    d = collect(**o, previous=previous_digest(out))
    os.makedirs(out, exist_ok=True)
    _write(join(out, 'digest.json'), json.dumps(d, ensure_ascii=False, indent=1))
    _write(join(out, 'digest.md'), render_digest(d))
    if d['meta']['pluginSessions']:
        prune_digests(out)
    print(f"{d['meta']['pluginSessions']} plugin sessions ({d['meta']['scanned']} scanned, last {d['meta']['days']} days), {len(d['signals']['list'])} signals → {join(out, 'digest.md')}")
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
