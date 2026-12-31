"""skills/retrospect/scripts/retro_miner.py on fake transcripts built in a temp folder: which sessions count, the day window,
usage, guard firings, handoff status, evidence refs on the right line, redaction, dedupe, the command line."""
import json
import os
import re
import shutil
import subprocess
import sys
from os.path import join

from support import REPO, ROOT, SKILLS, Case, jsonl, load, main, put, read

import retro_miner as rm
from team_state import empty_backlog, iso, ms_of

TOOL = join(SKILLS, 'retrospect', 'scripts', 'retro_miner.py')
NOW = '2026-11-22T12:00:00.000Z'
USAGE = {'input_tokens': 10, 'cache_creation_input_tokens': 100, 'cache_read_input_tokens': 1000, 'output_tokens': 20}
HINT = 'technical-team: end with your Handoff block from specialist-rules (### Handoff, then - Status: done | blocked | needs-input, - Files, - Evidence, - Next).'
OK = '### Handoff\n- Status: done\n- Evidence: ok'


def at(days_ago):
    return iso(ms_of(NOW) - days_ago * 864e5)


SINCE = at(10)


def user(text, ts, **extra):
    return {'type': 'user', 'timestamp': ts, 'cwd': '/w/app', 'message': {'role': 'user', 'content': text}, **extra}


def tool(name, given, ts, tid=None):
    return {'type': 'assistant', 'timestamp': ts, 'message': {'role': 'assistant', 'model': 'claude-sonnet-5-5', 'usage': USAGE, 'content': [{'type': 'tool_use', 'id': tid or f't-{name}', 'name': name, 'input': given}]}}


def result(tid, text, ts, is_error=False):
    return {'type': 'user', 'timestamp': ts, 'message': {'role': 'user', 'content': [{'type': 'tool_result', 'tool_use_id': tid, 'content': text, 'is_error': is_error}]}}


def say(text, ts):
    return {'type': 'assistant', 'timestamp': ts, 'message': {'role': 'assistant', 'model': 'claude-sonnet-5-5', 'usage': USAGE, 'content': [{'type': 'text', 'text': text}]}}


def blocked(ts):
    """A SubagentStop hook that sent the agent back."""
    return {'type': 'attachment', 'timestamp': ts, 'attachment': {'type': 'hook_blocking_error', 'hookEvent': 'SubagentStop', 'blockingError': {'blockingError': HINT}}}


def write(f, *rows):
    return put(f, jsonl(rows) + '\n')


def agent(folder, name, kind, *rows, **meta):
    write(join(folder, f'agent-{name}.jsonl'), *rows)
    put(join(folder, f'agent-{name}.meta.json'), {'agentType': f'technical-team:{kind}', **meta})


def command(name, args=''):
    return f'<command-name>/technical-team:{name}</command-name>' + (f'\n<command-args>{args}</command-args>' if args else '')


def signal(d, sid):
    return next((x for x in d['signals']['list'] if x['id'] == sid), None)


class Miner(Case):
    def collect(self, root, **o):
        return rm.collect(**{'root': root, 'now': NOW, 'days': 14, 'since': SINCE, **o})

    def fixture(self):
        root, t = self.tmp('retro-'), at(2)
        write(join(root, 'projA', 's1.jsonl'),
              user(command('feature', 'add export'), t, uuid='first-1'),  # L1
              tool('Agent', {'subagent_type': 'technical-team:team-developer', 'description': 'Build export'}, t, 'a1'),  # L2
              tool('Workflow', {'name': 'technical-team:team-build-loop', 'args': {}}, t),  # L3
              user('no, wrong file; my token=abcd1234secret', t),  # L4
              user('[Request interrupted by user]', t),  # L5
              tool('Edit', {'file_path': '/w/app/src/a.js', 'old_string': 'a', 'new_string': 'b'}, t),  # L6
              {'type': 'system', 'subtype': 'compact_boundary', 'timestamp': t},  # L7
              tool('Agent', {'subagent_type': 'Explore', 'description': 'find export code'}, t, 'x1'))  # L8
        subs = join(root, 'projA', 's1', 'subagents')
        agent(subs, 'a1', 'team-developer',
              tool('Bash', {'command': 'cd /w/app && npm test -- --watch'}, t, 'b1'),  # L1
              result('b1', 'Exit code 1\nFAIL a.test.js', t, True),  # L2
              blocked(t),  # L3
              say('Done.\n### Handoff\n- Status: blocked\n- Evidence: npm test fails', at(1.9)),  # L4
              model='claude-sonnet-5-5', description='Build export')
        # Workflow agents: one returns StructuredOutput (its Next names a role that no longer exists), one ends without a Handoff.
        flow = join(subs, 'workflows', 'wf_1')
        agent(flow, 'w1', 'team-qa', tool('Skill', {'skill': 'technical-team:test-process'}, t),
              tool('StructuredOutput', {'status': 'done', 'verdict': 'PASS', 'handoff': '### Handoff\n- Status: done\n- Evidence: 3 pass\n- Next: team-lead — close'}, t))
        agent(flow, 'w2', 'team-writer', say('All good, nothing else.', t))
        write(join(flow, 'journal.jsonl'), say('journal entry', t))  # a workflow journal is not an agent run
        # A probe: one tiny agent run, no command → left out.
        write(join(root, 'projD', 'p1.jsonl'), tool('Agent', {'subagent_type': 'technical-team:team-ba', 'description': 'probe'}, t, 'p'), user('spawn the subagent again', t, uuid='first-4'))
        write(join(root, 'projA', 's2.jsonl'), user('plain session, no plugin', t, uuid='first-2'))
        agent(subs, 'old', 'team-ba', say('old run', at(30)))  # a run of this session from before the window: not counted
        # Older than the window: excluded by mtime.
        old = write(join(root, 'projB', 'old.jsonl'), user(command('run'), at(40), uuid='first-3'))
        os.utime(old, (ms_of(at(40)) / 1000, ms_of(at(40)) / 1000))
        # A copied project: same transcript under another folder counts once.
        os.mkdir(join(root, 'projC'))
        shutil.copyfile(join(root, 'projA', 's1.jsonl'), join(root, 'projC', 's9.jsonl'))
        # A scratchpad session with a command: a probe all the same.
        write(join(root, 'C--Temp-claude-x-scratchpad-gateA', 'g1.jsonl'), user(command('run'), t, uuid='first-5'))
        write(join(root, 'C--Temp-claude-y-scratchpad-w2', 'g2.jsonl'), user('test the other plugin please', t, uuid='first-7'))
        # Plugin development in a repo that no longer exists: it edited plugin source.
        write(join(root, 'projOld', 'd1.jsonl'), user(command('run'), t, uuid='first-6', cwd='/gone/plugin-repo'),
              tool('Edit', {'file_path': '/gone/plugin-repo/plugins/team/agents/team-qa.md', 'old_string': 'a', 'new_string': 'b'}, t))
        return root

    def one_session(self, *rows):
        """A minimal session of the current flow; `rows` follow the typed command."""
        root = self.tmp('retro-one-')
        write(join(root, 'projN', 'n1.jsonl'), user(command('run', 'fix login'), at(2), uuid='n-1'), *rows)
        return self.collect(root)

    def test_parse_args_clamps_the_window_and_drops_an_unsubstituted_session_id(self):
        self.eq(rm.parse_args([])['days'], rm.DAYS['def'])
        o = rm.parse_args(['3', '--exclude-session', '${CLAUDE_SESSION_ID}'])
        self.eq(o['days'], rm.DAYS['min'])
        self.match(o['notes'][0], r'clamped')
        self.assertNotIn('exclude_session', o)
        self.eq(rm.parse_args(['--days', '90'])['days'], rm.DAYS['max'])

    def test_norm_bash_keys_a_command_by_its_plain_leading_words_redact_hides_secrets(self):
        for cmd, want in (('cd /w/app && npm test -- --watch', 'npm test'), ('git status --short', 'git status'), ('cat a.txt', None), ('python - <<EOF\nprint(1)\nEOF', None)):
            self.eq(rm.norm_bash(cmd), want)
        self.eq(rm.redact('key sk-abcdefghijklmnopqrstu and password: hunter2'), 'key [REDACTED] and [REDACTED]')

    def test_collect_keeps_plugin_sessions_in_the_window_once_with_usage_and_signals(self):
        d = self.collect(self.fixture())
        meta, sg = d['meta'], d['signals']
        self.eq(meta['pluginSessions'], 1, 'plain, old and copied sessions do not count')
        s = d['sessions'][0]
        self.eq(s['ref'], 'projA/s1.jsonl')
        self.eq(sg['usage']['commands'], {'feature': 1})
        self.eq(sg['usage']['skills'], {'test-process': 1}, 'skills loaded inside a specialist count')
        self.eq(sg['usage']['workflows'], {'team-build-loop': 1})
        self.eq(sg['usage']['agents'], {'team-developer': 1, 'team-qa': 1, 'team-writer': 1}, 'journal.jsonl and the old run do not count')
        self.eq(meta['probeSessionsExcluded'], 3, 'a tiny run and scratchpad sessions (plugin or not) are probes')
        self.ok(not any('scratchpad' in r['example']['ref'] for r in sg['inventory']), 'scratchpad prompts stay out of the work inventory')
        self.eq(meta['devSessionsExcluded'], 1, 'a session that edited plugin source is plugin development')

        ids = [x['id'] for x in sg['list']]
        self.eq(signal(d, 'guard-handoff-missing-team-developer')['evidence'][0]['ref'], 'projA/s1/subagents/agent-a1.jsonl:L3', 'ref points at the line')
        self.assertIn('handoff-blocked-team-developer', ids)
        self.assertIn('handoff-missing-team-writer', ids)
        qa = next(a for a in s['agents'] if a['type'] == 'technical-team:team-qa')
        self.eq([qa['workflow'], qa['status']], ['wf_1', 'done'], 'StructuredOutput handoff is read')
        self.assertIn('invalid-next-team-qa', ids, 'Next: team-lead names no shipped role')
        self.eq(s['corrections'][0]['actor'], 'workflow:team-build-loop', 'the correction is charged to the last team piece of the turn')
        self.eq(s['corrections'][0]['ref'], 'projA/s1.jsonl:L4')
        self.eq([bool(p['withTeam']) for p in s['prompts'][:2]], [True, False], 'a command prompt used the team')
        self.ok(sg['metrics']['handoffCompliancePct'] > 0)
        self.assertIn('feature', [r['type'] for r in sg['inventory']])
        self.assertIn('compactions', ids)
        self.ok(not any(x.startswith('unused-') for x in ids), 'too few sessions to call anything unused')
        self.eq(s['leadEdits'][0]['ref'], 'projA/s1.jsonl:L6')
        self.eq(s['otherAgents'][0]['type'], 'Explore')
        self.eq(len(s['interrupts']), 1)
        self.match(s['prompts'][1]['snippet'], r'\[REDACTED\]')
        self.no_match(json.dumps(d), r'abcd1234secret')
        self.assertIn('projA/s1/subagents/agent-a1.jsonl:L3', rm.render_digest(d))

    def test_collect_skips_the_excluded_session_and_other_projects_on_project(self):
        root = self.fixture()
        self.eq(self.collect(root, exclude_session='s1')['meta']['pluginSessions'], 1, 'the copy in projC remains')
        self.eq(self.collect(root, project='projB')['meta']['pluginSessions'], 0)

    def test_the_command_line_writes_digest_md_and_digest_json(self):
        out = self.tmp('retro-out-')
        r = subprocess.run([sys.executable, TOOL, '--root', self.fixture(), '--now', NOW, '--since', SINCE, '--out', out], stdout=subprocess.PIPE, stderr=subprocess.PIPE, encoding='utf-8')
        self.eq(r.returncode, 0, r.stderr)
        self.match(r.stdout, r'1 plugin sessions')
        self.match(read(join(out, 'digest.md')), r'^# Retrospect digest')
        self.eq(load(join(out, 'digest.json'))['meta']['pluginSessions'], 1)

    def test_work_type_prompt_key_and_show(self):
        for text, want in (('sửa lỗi đăng nhập', 'fix'), ('SỬA LỖI đăng nhập', 'fix'), ('add an export button', 'feature'), ('why is this slow?', 'question')):
            self.eq(rm.work_type(text), want)
        self.eq(rm.prompt_key('Run "npm test" in /w/app 3 times!'), rm.prompt_key('run "x" in /other/dir 5 times'))
        root = self.fixture()
        out = rm.show('projA/s1.jsonl:L4', root, 1)
        self.match(out, r'▶ L4 user')
        self.match(out, r'L3 assistant.*\[Workflow\]')
        self.no_match(out, r'abcd1234secret')
        self.match(rm.show('../../etc/passwd.jsonl:L1', root), r'outside|cannot read')

    def test_only_the_audited_plugin_version_counts_the_last_retro_gives_the_delta_column(self):
        root, cur, t = self.fixture(), rm.inventory()['version'], at(1)

        def cached(version):
            return {'file_path': f'/u/.claude/plugins/cache/m/technical-team/{version}/agents/team-qa.md'}
        # A cache run of an older version and one of the current version (before the version start: still current by path).
        write(join(root, 'projV', 'old.jsonl'), user(command('run'), t, uuid='v-1'), tool('Read', cached('0.1.0'), t))
        write(join(root, 'projV', 'cur.jsonl'), user(command('run'), at(12), uuid='v-2'), tool('Read', cached(cur), at(12)))
        d = self.collect(root, project='projV')
        self.eq([s['id'] for s in d['sessions']], ['cur'], 'the older version is out, the current one in')
        self.eq(d['meta']['olderVersionSessionsExcluded'], 1)
        self.eq(self.collect(root, project='projV', all_versions=True)['meta']['pluginSessions'], 2)
        # A session without a released version before the version start is an older run.
        self.eq(self.collect(root, since=at(1.5), project='projA')['meta']['pluginSessions'], 0)

        retro = self.tmp('retro-runs-')
        today = join(retro, '2026-11-22', 'evidence')
        put(join(retro, '2026-11-01', 'evidence', 'digest.json'), {'meta': {'generated': '2026-11-01T00:00:00Z', 'pluginVersion': '0.39.0'}, 'signals': {'metrics': {'promptsWithTeamPct': 20}}})
        prev = rm.previous_digest(today)
        self.eq(prev['version'], '0.39.0')
        self.assertIsNone(rm.previous_digest(join(retro, 'elsewhere')), 'only beside an evidence/ folder')
        put(join(retro, '2026-10-01', 'evidence', 'digest.json'), {})
        put(join(retro, '2026-10-01', 'changes.md'), 'x')
        put(join(today, 'digest.json'), {'previous': prev})
        self.eq(sorted(rm.prune_digests(today)), ['2026-10-01', '2026-11-01'])
        self.eq([self.exists(retro, f) for f in ('2026-11-01', '2026-10-01/evidence', '2026-10-01/changes.md', '2026-11-22/evidence/digest.json')], [False, False, True, True], 'only old digests go')
        self.eq(rm.previous_digest(today)['version'], '0.39.0', 'a second run that day still compares')
        md = rm.render_digest({**self.collect(root), 'previous': prev})
        self.match(md, r'vs last retro 2026-11-01 \(0\.39\.0\)')
        self.match(md, r'\| promptsWithTeamPct \| 20 \| \d+ \| -?\d+')

    def test_the_report_groups_proposals_by_agents_skills_commands_each_in_the_four_heading_frame(self):
        tpl, skill, drafts = (read(join(ROOT, 'skills/retrospect', f)) for f in ('references/report.md', 'SKILL.md', 'references/drafts.md'))
        self.eq(re.findall(r'^## (.+)$', tpl, re.M), ['Verdict', 'Agents', 'Skills', 'Commands', 'Since the last retro', 'Not acted on', 'Evidence'])
        self.eq(re.findall(r'^#### (.+)$', tpl, re.M), ['Why <new | update | delete>?', 'Improves which part?', 'Workflow', 'Committed improvement'], 'a proposal has the four headings in order')
        self.match(tpl, r'(?m)^### A1 · <new \| update \| delete> `agents/<name>\.md` · signal', 'a proposal names its action, file and signal')
        self.match(tpl, r'## Skills\n\nnone\n', 'an empty group is "none"')
        for h in ('Why new / update / delete?', 'Improves which part?', 'Workflow', 'Committed improvement'):
            self.assertIn(f'| {h} |', skill, f'skill Method §5 defines "{h}"')
        self.match(skill, r'≥2 real examples from ≥2 sessions')
        for k in ('| new |', '| update |', '| delete |', 'tests/contract.json'):
            self.assertIn(k, drafts, f'drafts.md covers {k}')
        self.match(read(join(ROOT, 'agents/team-retrospector.md')), r'four-heading frame')

    def test_a_newer_version_session_is_named_in_a_note_never_dropped_silently(self):
        root, t = self.fixture(), at(1)
        write(join(root, 'projN', 'new.jsonl'), user(command('run'), t, uuid='n-1'), tool('Read', {'file_path': '/u/.claude/plugins/cache/m/technical-team/999.0.0/agents/team-qa.md'}, t))
        meta = self.collect(root, project='projN')['meta']
        self.eq(meta['olderVersionSessionsExcluded'], 1)
        self.match(' | '.join(meta['notes']), r'1 sessions ran 999\.0\.0, newer than --plugin-root')

    def test_qa_setup_per_run_a_retest_that_signs_in_twice_is_a_signal_reading_login_js_is_not_a_setup(self):
        root, t = self.fixture(), at(2)
        write(join(root, 'projQ', 'q.jsonl'), user(command('fix', 'time'), t, uuid='q-1'), tool('Agent', {'subagent_type': 'technical-team:team-qa', 'description': 'retest'}, t, 'q1'))
        agent(join(root, 'projQ', 'q', 'subagents'), 'q1', 'team-qa', user('QA mode: retest. Re-check only the findings listed below', t),
              tool('Bash', {'command': 'cat src/login.js'}, t, 'r0'), tool('Bash', {'command': 'maestro test flows/login.yaml'}, t, 'r1'), tool('mcp__mobile__tap', {'text': 'Sign in'}, t, 'r2'), say(OK, t))
        d = self.collect(root, project='projQ', all_versions=True)
        self.eq(signal(d, 'qa-repeated-setup')['total'], 2, 'two setups, the file read is not one')
        self.eq(d['signals']['metrics']['qaSetupsPerRun'], 2)

    def test_brief_chars_per_role_the_follow_up_metrics_and_one_handoff_missing_per_run(self):
        root, t = self.tmp('retro-brief-'), at(2)
        big = {'input_tokens': 10, 'cache_creation_input_tokens': 5000, 'cache_read_input_tokens': 200000, 'output_tokens': 20}
        compact = {'type': 'system', 'subtype': 'compact_boundary', 'timestamp': t}

        def spawn(role, chars, tid):
            return tool('Agent', {'subagent_type': f'technical-team:{role}', 'description': 'x', 'prompt': 'x' * chars}, t, tid)
        write(join(root, 'projH', 'h.jsonl'), user(command('fix', 'crash'), t, uuid='h-1'), spawn('team-developer', 100, 'd1'), spawn('team-developer', 300, 'd2'), spawn('team-qa', 600, 'q1'),
              {'type': 'assistant', 'timestamp': t, 'message': {'role': 'assistant', 'usage': big, 'content': [{'type': 'text', 'text': 'ok'}]}}, compact, compact)
        # One run: a pre-handback deny, then a stop block on its prose reply → one miss. Resumed by a new message → a second miss.
        agent(join(root, 'projH', 'h', 'subagents'), 'd1', 'team-developer', user('fix the crash', t), tool('SubagentHandback', {'message': 'done'}, t, 'hb1'),
              result('hb1', f'PreToolUse:SubagentHandback hook error: {HINT}', t, True), say('Fixed it.', t), blocked(t), user('also fix the toast', t), say('Fixed the toast.', t), blocked(t))
        d = self.collect(root, project='projH', all_versions=True)
        self.eq(signal(d, 'guard-handoff-missing-team-developer')['total'], 2, 'deny + stop block in one run count once; the resumed run counts again')
        b, m = d['signals']['briefChars'], d['signals']['metrics']
        self.eq(b['all'], {'briefs': 3, 'avgChars': 333, 'maxChars': 600})
        self.eq(next(r for r in b['byRole'] if r['type'] == 'team-developer'), {'type': 'team-developer', 'briefs': 2, 'avgChars': 200, 'maxChars': 300})
        self.eq([m['briefCharsAvg'], m['leadContextMax'], m['compactions']], [333, 205010, 2])
        md = rm.render_digest({**d, 'previous': {'date': '2026-11-01', 'version': '0.42.1', 'metrics': {'briefCharsAvg': 400, 'leadContextMax': 300000, 'compactions': 5}}})
        for row in ('| briefCharsAvg | 400 | 333 | -67 |', '| leadContextMax | 300000 | 205010 | -94990 |', '| compactions | 5 | 2 | -3 |', '| team-qa | 1 | 600 | 600 |'):
            self.assertIn(row, md)

    def test_inventory_tolerates_a_plugin_without_workflows(self):
        root = self.tmp('retro-inv-')
        put(join(root, 'agents', 'team-qa.md'), '---\ndescription: qa\n---\n# QA\n')
        put(join(root, 'commands', 'fix.md'), '# fix\n')
        inv = rm.inventory(root)
        self.eq([inv['workflows'], inv['agents']], [[], ['team-qa']])
        self.assertNotIn('workflow', [x['kind'] for x in inv['definitions']])

    def test_per_item_lead_turns_and_runs_naming_the_item_findings_by_gate_reopen_escapes_board_drift(self):
        root, proj = self.tmp('retro-items-'), self.tmp('retro-proj-')
        os.makedirs(join(proj, '.team', 'items'))
        put(join(proj, '.team', 'backlog.json'), empty_backlog())
        put(join(proj, '.team', 'TASKS.md'), 'hand edited\n')  # drift: not the generated view
        t1, t2, t3, t4 = at(5), at(4.9), at(2), at(1.9)
        a = {'v': 1, 'slug': 'cart-tax', 'key': 'CART', 'title': 't', 'pipeline': 'feature', 'tier': 'T1', 'step': 'qa', 'status': 'done', 'next': 'n', 'round': 1,
             'findings': [{'id': 'F1', 'by': 'qa', 'blocking': True, 'reopened': 1}, {'id': 'F2', 'by': 'security', 'blocking': True}, {'id': 'F3', 'by': 'code-reviewer', 'blocking': False}]}

        def lead(text, ts):
            return user(text, ts, uuid=f'u-{ts}', cwd=proj)

        def item(slug, **given):
            return {'file_path': f'{proj}/.team/items/{slug}.json', **given}
        write(join(root, 'projI', 's9.jsonl'),
              lead(command('feature', 'add VAT'), t1),
              tool('Write', item('cart-tax', content=json.dumps(a)), t1, 'w1'),
              tool('Agent', {'subagent_type': 'technical-team:team-developer', 'prompt': 'Item: cart-tax · Key: CART'}, t2, 'g1'),
              tool('Edit', item('cart-tax', old_string='"round": 1', new_string='"round": 2'), t2, 'w1b'),  # replayed on the Write
              lead('fix the VAT bug in src/tax.js', t3),
              tool('Write', item('fix-tax', content=json.dumps({**a, 'slug': 'fix-tax', 'pipeline': 'fix', 'findings': []})), t3, 'w2'),
              tool('Bash', {'command': f"cat > {proj}/.team/items/hot-fix.json <<'EOF'\n{{\"slug\":\"hot-fix\",\"pipeline\":\"fix\",\"findings\":[]}}\nEOF"}, t3, 'b9'),  # a heredoc item write
              tool('Edit', {'file_path': f'{proj}/.team/backlog.json', 'old_string': '"issues": []', 'new_string': '"issues": [{ "id": "I7", "title": "VAT off", "type": "bug", "status": "open", "escaped": "CART" }]'}, t3, 'e1'))
        for name, slug, ts in (('d1', 'cart-tax', t2), ('d2', 'fix-tax', t4)):
            agent(join(root, 'projI', 's9', 'subagents'), name, 'team-developer', user(f'Item: {slug} · Key: CART\nGoal: build', ts), tool('Edit', {'file_path': f'{proj}/src/tax.js', 'old_string': 'a', 'new_string': 'b'}, ts, f'x{name}'), say(OK, ts))
        d = rm.collect(root=root, now=NOW, days=14, all_versions=True)
        m, it = d['signals']['metrics'], next(x for x in d['signals']['items']['list'] if x['slug'] == 'cart-tax')
        self.ok(it['leadCost'] > 0 and it['agentCost'] > 0 and it['cost'] == it['leadCost'] + it['agentCost'], 'item cost = its lead turns + its runs')
        self.eq(it['runs'], 1)
        self.eq(it['state']['round'], 2, 'an Edit of the item JSON is replayed on its last full text')
        self.eq([m['items'], m['itemsWithState']], [3, 3], 'Write, replayed Edit and heredoc each give a state')
        self.eq(m['bashItemWrites'], 1, 'a shell write of an item skips the post-write hook')
        self.eq([m['blockingQa'], m['blockingSecurity'], m['blockingReview'], m['blockingDba']], [1, 1, 0, 0])
        self.eq(m['reopenRatePct'], 33)
        self.eq(m['escapedBugs'], 1, 'the backlog issue marked escaped')
        self.eq(m['escapedBugsByFile'], 1, 'fix-tax touches src/tax.js of cart-tax, closed 3 days before')
        self.ok(m['boardDrift'] >= 1)
        self.assertIn('view-stale', [p['kind'] for p in d['signals']['board'][0]['problems']])
        md = rm.render_digest(d)
        self.match(md, r'\| tokensPerItem \| \d+ \|')
        self.match(md, r'\| Plugin version\(s\) \| Items \|')
        self.match(md, r'TASKS\.md view-stale')

    def test_an_item_state_an_agent_wrote_in_another_shape_does_not_stop_the_digest(self):
        d = self.one_session(tool('Write', {'file_path': '/w/app/.team/items/odd.json', 'content': '{"slug":"odd","findings":["F1 as text",3,{"by":"qa","blocking":true}]}'}, at(2)))
        self.eq(d['signals']['metrics']['blockingQa'], 1)

    def test_a_command_the_orchestrator_invokes_with_the_skill_tool_counts_as_a_command_not_as_an_unknown_skill(self):
        d = self.one_session(tool('Skill', {'skill': 'technical-team:run-kit'}, at(2)), tool('Skill', {'skill': 'technical-team:fix'}, at(2)))
        self.eq(d['signals']['usage']['commands'], {'run': 1, 'fix': 1})
        self.eq(d['signals']['usage']['skills'], {'run-kit': 1})
        self.assertNotIn('commands/fix', d['signals']['neverUsed'])
        self.assertIsNone(signal(d, 'unknown-skills'))

    def test_escaped_bugs_issues_marked_escaped_in_a_story_or_the_backlog_by_write_or_edit_once_per_issue_id(self):
        def iss(iid):
            return {'id': iid, 'title': 'VAT off', 'type': 'bug', 'status': 'open', 'escaped': 'CART'}

        def edit(new, old='x'):
            return tool('Edit', {'file_path': '/w/app/.team/backlog.json', 'old_string': old, 'new_string': new}, at(2))
        d = self.one_session(
            tool('Write', {'file_path': '/w/app/.team/backlog.json', 'content': json.dumps({**empty_backlog(), 'issues': [iss('I8'), {k: v for k, v in iss('I9').items() if k != 'escaped'}]})}, at(2)),
            tool('Write', {'file_path': '/w/app/.team/stories/I7.json', 'content': json.dumps({'v': 2, 'key': 'I7', 'issues': [iss('I7')]})}, at(2)),
            edit(json.dumps([iss('I8'), iss('I10')], indent=2)),  # I8 again
            edit('"status": "open", "escaped": "CART"', '"status": "open"'))  # names no issue: still counted
        self.eq(sorted(e['id'] for e in d['signals']['items']['escapes'][:3]), ['I10', 'I7', 'I8'])
        self.eq(d['signals']['metrics']['escapedBugs'], 4)

    def test_each_refusal_guard_py_writes_today_is_counted_under_its_rule(self):
        src = read(join(REPO, 'plugins/team/hooks/guard.py')) + read(join(REPO, 'plugins/team/tools/team_state.py'))
        for rule, text, source in (
                ('board-view', 'TASKS.md is generated from .team/stories/*.json and .team/backlog.json; write those', 'is generated from .team/stories/*.json and .team/backlog.json; write those'),
                ('board-write', 'stories/Z9.json refused:\n- v must be 2', ' refused:\\n- '),
                ('board-write', 'backlog.json would not be valid JSON (Unexpected end).', ' would not be valid JSON ('),
                ('board-shell', 'the board (.team/stories/, backlog.json and its views) is written with Write or Edit, so', 'the board (.team/stories/, backlog.json and its views) is written with Write or Edit'),
                ('builder-spawn', ".team/stories/CART.json has no contract.out: name at least one thing near the request that will not be done before a builder's spawn", 'that will not be done {before}'),
                ('no-proceed', 'CART-T1: nothing is built before the user has seen it. Show the tickets', 'nothing is built before the user has seen it'),
                ('no-proceed', 'the user has not seen this yet. Write nothing', 'the user has not seen this yet'),
                ('temp-patch', 'TEAM-TEMP' + '-PATCH left in the working tree (src/a.js:1).', ' left in the working tree (')):
            self.assertTrue(source in src, f'guard text changed: {source}')
            d = self.one_session(tool('Write', {}, at(2), 'g'), result('g', f'PreToolUse:Write hook error: technical-team: {text}', at(2), True))
            self.ok(signal(d, f'guard-{rule}-orchestrator'), f'{rule}: {text}')


if __name__ == '__main__':
    main()
