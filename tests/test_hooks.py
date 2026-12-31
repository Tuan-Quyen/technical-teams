"""plugins/team/hooks: the wiring in hooks.json and what guard.py decides, run as Claude Code runs it (a process, JSON on stdin)."""
import json
import os
import re
import subprocess
import sys
from os.path import isfile, join, normpath
from unittest import skipIf

from support import ROOT, Case, git, jsonl, load, main, put, read, repo

import team_state as ts

GUARD = join(ROOT, 'hooks', 'guard.py')
DEV, QA, REV, LEAD = (f'technical-team:team-{r}' for r in ('developer', 'qa', 'code-reviewer', 'orchestrator'))
MARK = 'TEAM-TEMP' + '-PATCH'
OK_REPORT = '### Handoff\n- Status: done\n- Files: none\n- Evidence: ok'


def tk(**o):
    return {'id': 'CART-T1', 'title': 'Round the discount', 'owner': 'developer', 'status': 'todo', 'files': ['src/cart.js'], **o}


def story(**o):
    s = {'v': 2, 'key': 'CART', 'title': 'Fix full discount total', 'status': 'todo', 'round': 0, 'gates': ['code-reviewer'],
         'contract': {'scope': 'Round the full discount total', 'accept': ['test/cart.test.js::full discount'], 'out': ['coupon codes']},
         'tickets': [tk()], 'issues': [{'id': 'I1', 'title': 'Full discount adds a cent', 'type': 'bug', 'status': 'open', 'ticket': 'CART-T1'}], **o}
    return {k: v for k, v in s.items() if v is not None}


def user(content):
    return {'type': 'user', 'message': {'content': content}}


def says(*blocks):
    return {'type': 'assistant', 'message': {'content': [{'type': 'text', 'text': b} if isinstance(b, str) else b for b in blocks]}}


def use(name, **given):
    return {'type': 'tool_use', 'name': name, 'input': given}


def out(r):
    return (r or {}).get('hookSpecificOutput') or {}


def decision(r):
    return out(r).get('permissionDecision')


def reason(r):
    return out(r).get('permissionDecisionReason') or ''


def told(r):
    return out(r).get('additionalContext') or ''


class Hook(Case):
    def run_hook(self, mode, **given):
        return self.raw(mode, json.dumps(given))

    def raw(self, mode, text):
        r = subprocess.run([sys.executable, GUARD, mode], input=text, stdout=subprocess.PIPE, stderr=subprocess.PIPE, encoding='utf-8')
        self.eq(r.returncode, 0, 'guard always exits 0')
        return json.loads(r.stdout) if r.stdout.strip() else None

    def team(self, prefix='tt-hook-', issues=()):
        d = self.tmp(prefix)
        self.board(d, issues)
        return d

    def board(self, d, issues=(), next_issue=2):
        os.makedirs(join(d, '.team', 'stories'), exist_ok=True)
        put(join(d, '.team', 'backlog.json'), {'v': 2, 'nextIssue': next_issue, 'sprint': {'current': None, 'next': None}, 'issues': list(issues)})

    def put_story(self, d, s):
        return put(join(d, '.team', 'stories', f"{s['key']}.json"), json.dumps(s, indent=2, ensure_ascii=False))

    def story(self, d, key='CART'):
        return load(join(d, '.team', 'stories', f'{key}.json'))

    def spawn(self, d, agent, prompt):
        return self.run_hook('pre-agent', cwd=d, tool_name='Agent', tool_input={'subagent_type': agent, 'prompt': prompt})

    def write(self, d, f, **given):
        return self.run_hook('pre-write', cwd=d, tool_name='Write', tool_input={'file_path': f, **given})

    def saved(self, d, f):
        return self.run_hook('post-write', cwd=d, tool_input={'file_path': f})

    def stop_as(self, d, agent, brief, handoff, **more):
        """An agent briefed with `brief` stops with `handoff` as its last message."""
        f = put(join(self.tmp('tt-tr-'), 't.jsonl'), jsonl([user(brief), says(handoff)]))
        return self.run_hook('subagent-stop', agent_type=agent, cwd=d, agent_transcript_path=f, **more)


class Wiring(Hook):
    def test_every_hook_runs_guard_py_through_python3_and_the_plugin_root(self):
        h = load(join(ROOT, 'hooks/hooks.json'))['hooks']
        got = {}
        for event, entries in h.items():
            for e in entries:
                for x in e['hooks']:
                    m = re.match(r'python3 "\$\{CLAUDE_PLUGIN_ROOT\}/hooks/guard\.py" ([a-z-]+)\Z', x['command'])
                    self.ok(m, x['command'])
                    got[event, m[1]] = e.get('matcher', '')
        self.match(got['PreToolUse', 'pre-shell'], r'Bash')
        self.eq(got['PreToolUse', 'pre-handback'], '^SubagentHandback$', 'guarded before the call ends the run')
        self.match(got['PreToolUse', 'pre-write'], r'Write\|Edit\|MultiEdit')
        self.eq(got['PreToolUse', 'pre-agent'], '^(Agent|Task)$')
        self.match(got['PostToolUse', 'post-write'], r'Write\|Edit')
        self.assertNotIn(('PostToolUse', 'post-bash'), got, 'no hook after a shell command: a commit moves nothing')
        self.eq(got['SubagentStop', 'subagent-stop'], '^technical-team:team-')
        self.assertIn(('SessionStart', 'session-start'), got)
        self.assertIn(('Stop', 'stop'), got)


class Shell(Hook):
    def sh(self, command, **more):
        return decision(self.run_hook('pre-shell', tool_input={'command': command}, **more))

    def test_git_commit_and_push_are_denied_for_specialists_only(self):
        for c in ('git commit -m x', 'git add -A && git commit -am x', 'git push origin main', 'git -C repo push', 'git -c user.name="A B" commit -m x', 'git --no-pager -C "my repo" push',
                  'git -C $(git rev-parse --show-toplevel) commit -am x', 'git -C /tmp/my\\ repo push'):
            self.eq(self.sh(c, agent_type=DEV), 'deny', c)
        for c in ('git status', 'git diff HEAD', 'git log --oneline', 'git log --grep commit', 'git show HEAD -- src/push.js', 'npm test'):
            self.assertIsNone(self.sh(c, agent_type=DEV), c)
        self.assertIsNone(self.sh('git push'), 'user session untouched')
        self.assertIsNone(self.sh('git push', agent_type=LEAD), 'orchestrator untouched')
        self.assertIsNone(self.sh('git push', agent_type='other-plugin:x'), 'other agents untouched')

    def test_a_shell_write_to_the_board_is_refused_for_any_session_reads_and_the_plugin_cli_are_not(self):
        for c in ('cat > .team/stories/CART.json <<EOF\n{}\nEOF', 'echo x >> .team/TASKS.md', "sed -i '' 's/todo/done/' .team/backlog.json",
                  'python3 -c "open(\'.team/stories/A.json\',\'w\').write(1)"', 'rm .team/stories/CART.json', 'cp /tmp/x.json .team/stories/CART.json',
                  'mv /tmp/b.json .team/backlog.json', 'mv .team/stories/CART.json /tmp/CART.json', 'git mv .team/stories/CART.json .team/stories/SHOP.json', 'node -e "fs.writeFileSync(\'.team/backlog.json\',x)"'):
            self.eq(self.sh(c), 'deny', c)
        for c in ('cat .team/TASKS.md', 'grep -n CART .team/stories/CART.json', 'cat .team/TASKS.md > /tmp/x', 'python3 plugins/team/tools/team_state.py close-sprint', 'npm test',
                  'python3 -c "import json;print(json.dumps(json.load(open(\'.team/backlog.json\'))[\'issues\']))"', 'python3 -c "import json;print(json.load(open(\'.team/stories/CART.json\'))[\'next\'])"',
                  'cp .team/backlog.json /tmp/b.json', 'git rm --cached .team/TASKS.md', 'docker run --rm app cat .team/backlog.json', 'node -e "console.log(require(\'./.team/backlog.json\').nextIssue)"'):
            self.assertIsNone(self.sh(c), c)

    def test_a_cli_call_in_the_same_command_does_not_let_a_shell_write_to_the_board_through(self):
        cli = 'python3 "/Users/a/Library/Application Support/plug in/tools/team_state.py"'
        for c in ("cat > .team/stories/CART.json <<'E'\n{}\nE\nS=$(find ~/.claude -name team_state.py | head -1); python3 $S render .team",
                  "T=/x/tools/team_state.py; python3 $T --help | head; cat > \"$M/.team/stories/CART.json\" <<'E'\n{}\nE",
                  f"python3 - <<'E'\nimport json\np='.team/stories/CART.json'; d=json.load(open(p))\njson.dump(d,open(p,'w'))\nE\n{cli} check .team",
                  f'{cli} render .team && rm .team/stories/CART.json', f'{cli} report | tee .team/TASKS.md', 'echo team_state.py > .team/backlog.json'):
            self.eq(self.sh(c), 'deny', c)
        for c in (f'{cli} render .team', f'{cli} check .team 2>&1 | grep -i cart; cat .team/TASKS.md', 'python3 "${CLAUDE_PLUGIN_ROOT}/tools/team_state.py" from-issue I3 && cat .team/stories/I3.json',
                  'python3 /Users/a/Application\\ Support/tools/team_state.py report --json > /tmp/r.json', "python3 '/a b/team_state.py' accept CART qa .team; git status",
                  f"python3 -c \"import json;json.dump({{}},open('/tmp/r.json','w'))\"; {cli} docs .team/stories/"):
            self.assertIsNone(self.sh(c), c)


class Handback(Hook):
    def test_subagent_stop_sends_a_prose_reply_without_handoff_back_once_never_a_structured_or_repeated_stop(self):
        def stop(message, agent=QA, **more):
            return self.run_hook('subagent-stop', agent_type=agent, last_assistant_message=message, **more)
        self.eq((stop('All good, tests pass.') or {}).get('decision'), 'block')
        self.assertIsNone(stop('### Handoff\n- Status: needs-input\n- Files: none\n- Evidence: none'))
        self.assertIsNone(stop('x', stop_hook_active=True), 'no loop')
        self.assertIsNone(stop('{"status":"done"}'), 'workflow structured output')
        self.assertIsNone(stop(''), 'empty')
        self.assertIsNone(stop('hi', LEAD), 'orchestrator untouched')
        self.assertIsNone(self.raw('subagent-stop', 'not json'), 'bad input is ignored')

    def test_pre_handback_refuses_a_specialist_report_without_its_handoff_block(self):
        def call(agent, message):
            return decision(self.run_hook('pre-handback', agent_type=agent, tool_name='SubagentHandback', tool_input={'message': message}))
        self.eq(call(QA, 'ok'), 'deny')
        self.eq(call(QA, 'ok\n- Status: done\n- Evidence: npm test 4/4'), 'deny', 'fields without the ### Handoff heading')
        self.assertIsNone(call(QA, 'ok\n### Handoff\n- Status: blocked\n- Files: none\n- Evidence: npm test failed'))
        self.assertIsNone(call(LEAD, 'ok'), 'orchestrator untouched')
        self.assertIsNone(call(None, 'ok'), 'non-team subagents untouched')

    def test_subagent_stop_reads_the_subagent_transcript_when_last_assistant_message_is_empty(self):
        d = self.tmp()

        def stop(*events, **more):
            f = put(join(d, 't.jsonl'), jsonl(events))
            return (self.run_hook('subagent-stop', agent_type=QA, agent_transcript_path=f, **more) or {}).get('decision')
        self.eq(stop(says('working'), says('Done, all tests pass.'), last_assistant_message=''), 'block')
        self.assertIsNone(stop(says('### Handoff\n- Status: done\n- Files: none\n- Evidence: npm test 4/4')))
        self.assertIsNone(stop(says('thinking'), says(use('StructuredOutput'))), 'ended on a tool call')
        self.eq(stop(says(use('SubagentHandback', message='ok'))), 'block', 'handback without handoff')
        self.assertIsNone(stop(says(use('SubagentHandback', message='ok\n### Handoff\n- Status: done\n- Evidence: none'))), 'handback with handoff')
        self.assertIsNone(self.run_hook('subagent-stop', agent_type=QA, agent_transcript_path=join(d, 'missing.jsonl')), 'missing transcript')


class Writes(Hook):
    def test_the_views_are_refused_a_story_write_that_breaks_the_schema_or_moves_a_status_is_refused_any_session(self):
        d = self.team()
        f = self.put_story(d, story())
        self.eq(decision(self.write(d, join(d, '.team', 'TASKS.md'), content='x')), 'deny', 'TASKS.md is generated')
        self.eq(decision(self.write(d, join(d, '.team', 'ISSUES.md'), content='x')), 'deny', 'ISSUES.md is generated')
        self.eq(decision(self.write(d, f, content='{not json')), 'deny')
        r = self.write(d, f, content=json.dumps(story(tickets=[tk(status='done')])))
        self.eq(decision(r), 'deny')
        self.match(reason(r), r'CART-T1 status todo → done')
        r = self.run_hook('pre-write', cwd=d, tool_name='Edit', tool_input={'file_path': f, 'old_string': '"status": "open"', 'new_string': '"status": "fixed"'})
        self.eq(decision(r), 'deny', "an Edit is applied before the check; fixed is the hook's")
        ok = story(next='Build CART-T1', tickets=[tk(), {'id': 'CART-T2', 'title': 'Add a test', 'owner': 'developer', 'status': 'todo', 'files': ['test/cart.test.js']}])
        self.assertIsNone(self.write(d, f, content=json.dumps(ok)), "plan fields and a new todo ticket are the writer's")
        self.eq(decision(self.write(d, join(d, '.team', 'stories', 'NEW.json'), content=json.dumps(story()))), 'deny', 'file name must match the key')
        self.assertIsNone(self.write(d, join(d, 'src', 'cart.js'), content='x'), 'other files untouched')

    def test_a_new_issue_below_the_bar_is_refused_one_moved_out_of_a_story_is_not(self):
        d = self.team()
        self.put_story(d, story())

        def w(**i):
            return self.write(d, join(d, '.team', 'backlog.json'), content=json.dumps({'v': 2, 'nextIssue': 3, 'sprint': {'current': None, 'next': None}, 'issues': [i]}))
        no = w(id='I2', title='Test name is stale', type='debt', status='new', severity='trivial', source='CART#F2')
        self.eq(decision(no), 'deny')
        self.match(reason(no), r'below the bar[\s\S]*one line of your report')
        self.assertIsNone(w(id='I2', title='Total is wrong', type='bug', status='new', severity='major', source='CART#F2', seen='npm test: total 101', hurts='a buyer pays too much'))
        self.assertIsNone(w(id='I1', title='Full discount adds a cent', type='bug', status='open'), 'moved')

    def test_the_page_of_design_options_needs_no_go_design_md_does(self):
        d = self.team()
        t = put(join(d, 'a.jsonl'), jsonl([user('Story: CART')]))

        def write(f):
            return decision(self.run_hook('pre-write', agent_type='technical-team:team-designer', cwd=d, agent_transcript_path=t, tool_input={'file_path': join(d, '.team', f), 'content': 'x'}))
        self.assertIsNone(write('work/design-options.html'))
        self.eq(write('DESIGN.md'), 'deny')

    def test_a_specialist_writes_only_after_a_message_to_it_has_the_proceed_line(self):
        d = self.team()
        own = join(d, 's', 'subagents', 'agent-a1.jsonl')

        def write(f, **over):
            given = {'cwd': d, 'agent_type': 'technical-team:team-ba', 'agent_id': 'a1', 'transcript_path': join(d, 's.jsonl'), 'tool_input': {'file_path': normpath(join(d, f)), 'content': 'x'}, **over}
            return decision(self.run_hook('pre-write', **given))
        put(own, jsonl([user('Story: CART\nGoal: the spec'), says('Proceed: I said so'), user([{'type': 'tool_result', 'content': 'Proceed: from a file'}])]))
        self.eq(write('.team/work/CART.md'), 'deny', "neither its own words nor a tool's output is the user's go")
        self.eq(write('src/a.js'), 'deny')
        self.assertIsNone(write('.team/retrospect/.gitignore'), 'local data of a script')
        self.assertIsNone(write('.team/work/CART.md', agent_type=''), "the user's session is not touched")
        self.assertIsNone(write('../elsewhere/notes.txt'), 'outside the project')
        self.assertIsNone(write('.team/work/CART.md', agent_id='zz'), 'no transcript → no opinion')
        put(own, jsonl([user('Story: CART\nGoal: the spec'), user([{'type': 'text', 'text': 'The user answered.\nProceed: ok'}])]))
        self.assertIsNone(write('.team/work/CART.md'), 'a later message brings the go')

    def test_from_a_subfolder_the_proceed_line_is_asked_for_the_whole_repo_and_not_past_its_root(self):
        top = self.tmp('guard-sub-')
        own = join(top, 'agent.jsonl')

        def write(cwd, f):
            return decision(self.run_hook('pre-write', cwd=cwd, agent_type=DEV, agent_transcript_path=own, tool_input={'file_path': f, 'content': 'x'}))
        rep = join(top, 'repo')
        deep, tree = join(rep, 'src', 'ui'), join(rep, 'wt')
        tree_deep = join(tree, 'src')
        for x in (deep, tree_deep, join(rep, '.git')):
            os.makedirs(x)
        put(join(tree, '.git'), 'gitdir: elsewhere\n')  # a worktree's .git is a file
        put(own, jsonl([user('Story: CART')]))
        self.eq(write(deep, join(rep, 'src', 'a.js')), 'deny', "above the shell's folder")
        self.eq(write(deep, join(rep, 'README.md')), 'deny', 'at the repo root')
        self.eq(write(tree_deep, join(tree, 'a.js')), 'deny', 'a worktree')
        self.assertIsNone(write(deep, join(top, 'notes.txt')), 'outside the repo')
        self.assertIsNone(write(deep, join(top, 'repo-2', 'a.js')), 'a sibling whose name starts the same')
        put(own, jsonl([user('Story: CART\nProceed: ok')]))
        self.assertIsNone(write(deep, join(rep, 'src', 'a.js')), 'the go')

    def test_team_json_is_checked_on_write(self):
        d = self.team()
        f = join(d, '.team', 'team.json')
        self.eq(decision(self.write(d, f, content='{"gates":{"never":["code-reviewer"]}}')), 'deny')
        self.assertIsNone(self.write(d, f, content='{"gates":{"always":["qa"]}}'))


class Saved(Hook):
    def test_a_board_write_regenerates_tasks_md_and_issues_md_and_tells_plan_problems_never_a_block(self):
        d = self.team()
        r = self.saved(d, self.put_story(d, story(tickets=[tk(files=[])])))
        self.match(told(r), r'CART-T1 files: no files')
        self.assertIsNone(decision(r))
        self.match(read(join(d, '.team', 'TASKS.md')), r'^# Task board')
        self.match(read(join(d, '.team', 'ISSUES.md')), r'\| I1 \| Full discount adds a cent \|')
        self.assertIsNone(self.saved(d, join(d, 'src', 'a.js')), 'other files untouched')

    def test_an_ac_of_the_spec_that_is_in_no_ticket_is_told_never_a_block(self):
        d = self.team()
        put(join(d, '.team', 'work', 'CART.md'), '### Acceptance criteria\n- AC1: a → b\n- AC2: c → d\n')
        r = self.saved(d, self.put_story(d, story(tickets=[tk(acs=['AC1'])])))
        self.match(told(r), r'CART uncovered-ac: AC2 in no ticket')
        self.ok(not decision(r) and 'decision' not in r)

    def test_a_spec_save_tells_the_acs_in_no_ticket_once_the_story_has_tickets(self):
        d = self.team()
        f = put(join(d, '.team', 'work', 'CART.md'), '### Acceptance criteria\n- AC1: a → b\n- AC2: c → d\n')
        self.no_match(told(self.saved(d, f)), r'uncovered-ac', 'no story yet')
        self.put_story(d, story(tickets=[]))
        self.no_match(told(self.saved(d, f)), r'uncovered-ac', 'no tickets yet')
        self.put_story(d, story(tickets=[tk(acs=['AC1'], files=[])]))
        got = told(self.saved(d, f))
        self.match(got, r'CART uncovered-ac: AC2 in no ticket')
        self.no_match(got, r'no files', 'only that rule')

    def test_a_documents_problems_are_told_design_md_sends_the_options_page_to_archive(self):
        d = self.team()

        def save(f, text):
            return told(self.run_hook('post-write', cwd=d, tool_input={'file_path': put(join(d, '.team', f), text), 'content': text}))
        self.match(save('work/CART.md', '# CART: Cart\n\n## Spec\n'), r'work/CART\.md: no "Design"')
        put(join(d, '.team', 'work', 'design-options.html'), '<p>')
        parts = ('Style', 'Foundations', 'Components', 'Layout', 'Motion', 'Patterns', 'Wording', 'Accessibility', 'Decisions')
        self.eq(save('DESIGN.md', '# Design\n\n' + '\n'.join(f'## {x}\nnone\n' for x in parts)), 'technical-team board:\nwork/design-options.html → archive/ (the choice is in DESIGN.md)')
        self.ok(self.exists(d, '.team', 'archive', 'design-options.html'))

    def test_a_conceded_challenge_written_after_the_gates_pass_closes_the_story(self):
        d = self.team()
        f = {'id': 'F1', 'title': 'Total off by a cent', 'by': 'code-reviewer', 'severity': 'major', 'blocking': True, 'file': 'src/cart.js:4', 'test': 'a.js:1 → b.js:2',
             'detail': 'a full discount leaves one cent', 'owner': 'CART-T1', 'status': 'challenged'}
        s = story(status='doing', round=1, verdicts={'code-reviewer': {'v': 'PASS', 'round': 1}}, findings=[f], issues=[], tickets=[tk(status='doing', built=True)])
        self.saved(d, self.put_story(d, s))
        self.eq(self.story(d)['status'], 'doing', 'still challenged')
        self.saved(d, self.put_story(d, {**s, 'findings': [{**f, 'status': 'rejected'}]}))
        self.eq(self.story(d)['status'], 'done')


class Spawns(Hook):
    def test_a_builder_spawned_with_a_ticket_line_moves_it_doing_and_its_issue_in_progress_other_spawns_do_nothing(self):
        d = self.team()
        self.put_story(d, story())
        self.assertIsNone(self.spawn(d, REV, 'Story: CART · Ticket: CART-T1'), 'a gate moves no ticket')
        self.eq(self.story(d)['tickets'][0]['status'], 'todo')
        self.match(told(self.spawn(d, DEV, 'Story: CART · Ticket: CART-T1\nProceed: ok\nGoal: round the discount')), r'CART-T1 todo → doing')
        s = self.story(d)
        self.eq([s['tickets'][0]['status'], s['issues'][0]['status'], s['status']], ['doing', 'in-progress', 'doing'])
        self.match(read(join(d, '.team', 'TASKS.md')), r'\| CART-T1 \| Round the discount \| developer \| doing \|')
        put(join(d, '.team', 'stories', 'BAD.json'), '{"v":2,"key":"BAD"')
        for ticket, rx in (('CART-T9', r'not a ticket'), ('NOPE-T1', r'no \.team/stories/NOPE\.json'), ('BAD-T1', r'BAD\.json is invalid')):
            r = self.spawn(d, DEV, f'Ticket: {ticket}\nProceed: ok')
            self.eq(decision(r), 'deny', ticket)
            self.match(reason(r), rx)

    def test_a_builder_spawn_for_a_story_with_no_contract_accept_is_denied_the_ticket_stays_todo(self):
        d = self.team()
        self.put_story(d, story(contract=None))
        r = self.spawn(d, DEV, 'Story: CART · Ticket: CART-T1\nProceed: ok')
        self.eq(decision(r), 'deny')
        self.match(reason(r), r'no contract\.accept')
        self.eq(self.story(d)['tickets'][0]['status'], 'todo')
        self.put_story(d, story(contract={'scope': 'Round the total', 'accept': ['test/cart.test.js::full discount'], 'out': []}))
        self.match(reason(self.spawn(d, DEV, 'Ticket: CART-T1\nProceed: ok')), r'no contract\.out')
        self.assertIsNone(self.spawn(d, 'technical-team:team-debugger', 'Story: CART · Ticket: CART-T1'), 'the debugger runs before the contract')

    def test_a_builder_spawn_for_a_dropped_ticket_is_denied_the_board_stays_closed(self):
        d = self.team()
        self.put_story(d, story(status='done', closed='2026-12-08', tickets=[tk(status='dropped', files=[], closed='2026-12-08')],
                                issues=[{'id': 'I1', 'title': 'Full discount adds a cent', 'type': 'bug', 'status': 'not-a-bug', 'ticket': 'CART-T1', 'closed': '2026-12-08'}]))
        r = self.spawn(d, DEV, 'Story: CART · Ticket: CART-T1\nProceed: ok')
        self.eq(decision(r), 'deny')
        self.match(reason(r), r'dropped by the user')
        self.eq([self.story(d)['tickets'][0]['status'], self.story(d)['status']], ['dropped', 'done'])

    def test_a_builder_spawn_without_the_users_proceed_line_is_denied_and_moves_nothing(self):
        d = self.team()
        self.put_story(d, story())
        for p in ('Story: CART · Ticket: CART-T1', 'Ticket: CART-T1\nProceed:', "Ticket: CART-T1\nProceed: <the user's words>", 'Ticket: CART-T1\nThe brief has no `Proceed: ok` line'):
            r = self.spawn(d, DEV, p)
            self.eq(decision(r), 'deny', p)
            self.match(reason(r), r'wait for their go')
        self.eq(self.story(d)['tickets'][0]['status'], 'todo')
        self.assertIsNone(decision(self.spawn(d, DEV, 'Ticket: CART-T1\nProceed: làm đi')))
        self.eq(self.story(d)['tickets'][0]['status'], 'doing')

    def test_a_new_ui_is_not_built_before_the_user_picked_from_working_samples_or_said_to_skip(self):
        page = '<button>Draw</button>'

        def setup(*files, **o):
            d = self.team()
            git(d, 'init', '-q')
            self.put_story(d, story(tickets=[tk(files=list(files) or ['src/renderer/Editor.tsx'])], **o))
            return d

        def build(d):
            return self.spawn(d, DEV, 'Story: CART · Ticket: CART-T1\nProceed: ok')

        def denied(d, msg):
            r = build(d)
            self.eq(decision(r), 'deny', msg)
            self.match(reason(r), r'new UI nobody has seen', msg)

        def passes(d, msg):
            self.assertNotEqual(decision(build(d)), 'deny', msg)
            self.eq(self.story(d)['tickets'][0]['status'], 'doing', msg)

        none = setup()
        denied(none, 'no page')
        put(join(none, '.team/DESIGN.md'), '# Design')
        denied(none, 'DESIGN.md without a page: a theme picked from a list')
        put(join(none, '.team/archive/design-options.html'), '<pre>wireframe</pre>')
        denied(none, 'a page nothing on it works')

        picked = setup()
        put(join(picked, '.team/work/design-options.html'), page)
        denied(picked, 'shown, not picked')
        self.saved(picked, put(join(picked, '.team/DESIGN.md'), '# Design'))
        passes(picked, 'picked')

        skip = setup()
        s = self.story(skip)
        self.put_story(skip, {**s, 'decisions': [{'date': '2026-12-30', 'by': 'user', 'text': 'no samples, just build', 'skip': 'design-options'}]})
        passes(skip, 'the user skipped it')
        self.match(','.join(ts.validate_story({**s, 'decisions': [{'by': 'orchestrator', 'text': 'x', 'skip': 'design-options'}]})), r'decisions: skip')

        for f in ('src/main.ts', 'shop/views/orders.py', 'internal/components/db.go', 'db/views/totals.sql', 'templates/email.html'):
            passes(setup(f), f'{f}: no UI file')
        for f in ('src/components/', 'lib/main.dart', 'index.html', 'src/pages/home.js'):
            denied(setup(f), f)
        for ticket, there in (('index.html', 'index.html'), ('src/components/', 'src/components/A.tsx'), ('src/New.tsx', 'src/App.tsx')):
            old = setup(ticket)
            put(join(old, there), '')
            passes(old, f'{there}: the repo has a UI already')
        docs = setup()
        put(join(docs, 'docs/index.html'), '')
        denied(docs, "a docs page is not the product's UI")
        fresh = setup(pipeline='new')
        put(join(fresh, 'src/App.tsx'), '')
        denied(fresh, 'new: a scaffold is not a UI somebody chose')
        self.put_story(fresh, story(key='OLD', status='done', tickets=[tk(id='OLD-T1', status='done', files=['src/App.tsx'])], issues=[]))
        passes(fresh, 'new: an earlier UI ticket is done')


class Stops(Hook):
    BRIEF = 'Story: CART · Ticket: CART-T1\nProceed: ok\nGoal: x'

    def test_builder_blocked_or_done_then_the_gate_verdict_closes_the_ticket_and_its_issue_fail_reopens(self):
        d = self.team()
        self.put_story(d, story())

        def ticket():
            return self.story(d)['tickets'][0]['status']
        self.spawn(d, DEV, self.BRIEF)
        self.stop_as(d, DEV, self.BRIEF, '### Handoff\n- Status: blocked\n- Evidence: repro fails')
        self.eq(ticket(), 'blocked')
        self.spawn(d, DEV, self.BRIEF)
        self.stop_as(d, DEV, self.BRIEF, '### Handoff\n- Status: done\n- Evidence: npm test 5/5')
        self.eq(ticket(), 'doing', 'built, not done: the gate has not passed')
        self.stop_as(d, REV, 'Story: CART\nReview the diff', '### Handoff\n- Status: done\n- Verdict: FAIL\n- Evidence: F1')
        self.eq(ticket(), 'doing')
        self.stop_as(d, DEV, self.BRIEF, '### Handoff\n- Status: done\n- Evidence: npm test 6/6')
        self.stop_as(d, REV, 'Story: CART', '### Handoff\n- Status: done\n- Verdict: PASS (not run: e2e)\n- Evidence: x')
        self.eq(ticket(), 'doing', 'PASS (not run) is not a PASS')
        v = self.story(d)['verdicts']['code-reviewer']
        self.eq([v['v'], v['checks']], ['NOT-RUN', 'e2e'], 'it replaces the FAIL and keeps the check')
        self.stop_as(d, REV, 'Story: CART\nReview the diff', '### Handoff\n- Status: done\n- Verdict: PASS\n- Evidence: clean')
        s = self.story(d)
        self.eq([s['tickets'][0]['status'], s['issues'][0]['status'], s['status']], ['done', 'fixed', 'done'])
        self.ok(s['closed'] and 'findings' not in s and 'round' not in s, 'a done story is compacted')
        self.match(read(join(d, '.team', 'ISSUES.md')), r'\| I1 \|[^\n]*\| fixed \| CART \|')

    def test_files_the_builder_changed_that_no_ticket_lists_go_to_the_ticket_tests_docs_and_others_changes_do_not(self):
        d = self.team()
        files = ('src/cart.js', 'src/tax.js', 'src/shell.js', 'src/mine.js', 'test/tax.test.js', 'README.md')
        for f in files:
            put(join(d, f), '1')
        self.put_story(d, story())
        repo(d)
        for f in files:
            put(join(d, f), '2')
        brief, tr = 'Story: CART · Ticket: CART-T1\nProceed: ok', join(self.tmp(), 't.jsonl')

        def edit(f):
            return use('Edit', file_path=join(d, f))

        def stop(*uses):
            self.spawn(d, DEV, brief)
            put(tr, jsonl([user(brief), says(*uses), says('### Handoff\n- Status: done\n- Evidence: 5/5')]))
            self.run_hook('subagent-stop', agent_type=DEV, cwd=d, agent_transcript_path=tr)
            return self.story(d)['tickets'][0].get('outside')
        cart = edit('src/cart.js')
        self.eq(stop(cart, edit('src/tax.js'), edit('test/tax.test.js'), edit('README.md'), use('Read', file_path=join(d, 'src/mine.js')), use('Bash', command='cat src/mine.js'), use('Bash', command='sed -i s/1/2/ src/shell.js')),
                ['src/shell.js', 'src/tax.js'])
        self.eq(stop(cart), ['src/shell.js', 'src/tax.js'], 'the next builder did not touch them: still noted')
        put(join(d, 'src/tax.js'), '1')
        self.eq(stop(cart), ['src/shell.js'], 'taken out: gone')
        s = self.story(d)
        s['tickets'][0]['files'].append('src/shell.js')
        self.put_story(d, s)
        self.assertIsNone(stop(cart), 'listed: gone')
        put(join(d, '.team/ARCHITECTURE.md'), '## Structure\n```\nsrc/\n└── cart/   the cart\n```\n')
        put(join(d, 'src/pay/a.js'), '1')
        stop(use('Write', file_path=join(d, 'src/pay/a.js')))
        self.eq(self.story(d)['folders'], ['src/pay/'], 'a new folder the tree does not show')

    @skipIf(os.name == 'nt', 'symlinks')
    def test_a_hand_back_from_a_subfolder_still_reaches_the_board_up_to_the_git_root_and_no_further(self):
        d = self.tmp('guard-cwd-')
        app = join(d, 'app')
        deep, tr = join(app, 'lib', 'cart'), join(self.tmp(), 't.jsonl')
        self.board(app)
        put(join(d, '.gitignore'), '.team/\n.claude/\n')
        put(join(deep, 'a.js'), '1\n')
        repo(d)

        def stop_from(cwd, handoff):
            put(tr, jsonl([user('Story: CART · Ticket: CART-T1\nProceed: ok'), says(use('Write', file_path=join(app, 'src/auth/login.js'))), says(f'### Handoff\n{handoff}\n- Evidence: 3/3')]))
            return self.run_hook('subagent-stop', agent_type=DEV, cwd=cwd, agent_transcript_path=tr)
        doing = story(status='doing', tickets=[tk(status='doing', built=False)])
        self.put_story(app, doing)
        put(join(app, 'src', 'auth', 'login.js'), 'x\n')
        stop_from(deep, '- Status: done')
        s = self.story(app)
        self.assertIs(s['tickets'][0]['built'], True)
        self.eq(s['gates'], ['code-reviewer', 'security'], "the diff is the project's, not the subfolder's")
        self.eq(s['tickets'][0]['outside'], ['src/auth/login.js'], 'paths start at the project')
        self.match(reason(self.spawn(deep, DEV, 'Ticket: CART-T9\nProceed: ok')), r'not a ticket', 'a spawn from there is checked too')
        # A worktree's root holds a .git file: the board of the checkout around it is not this one's.
        wt = join(app, '.claude', 'worktrees', 'w1')
        git(d, 'worktree', 'add', '-q', wt)
        self.ok(isfile(join(wt, '.git')))
        self.put_story(app, doing)
        stop_from(join(wt, 'app', 'lib', 'cart'), '- Status: blocked')
        self.eq(self.story(app)['tickets'][0]['status'], 'doing', 'never past the git root')
        os.symlink(join(app, '.team'), join(wt, 'app', '.team'))
        stop_from(join(wt, 'app', 'lib', 'cart'), '- Status: blocked')
        self.eq(self.story(app)['tickets'][0]['status'], 'blocked', "the worktree's own link to the board is found")
        loose = self.team()
        self.put_story(loose, doing)
        os.mkdir(join(loose, 'src'))
        self.assertIsNone(stop_from(join(loose, 'src'), '- Status: blocked'))
        self.eq(self.story(loose)['tickets'][0]['status'], 'doing', 'outside git: only at cwd')

    def test_the_stop_after_a_block_still_records_the_verdict(self):
        d = self.team()
        self.put_story(d, story())
        self.spawn(d, DEV, self.BRIEF)
        self.stop_as(d, DEV, self.BRIEF, '### Handoff\n- Status: done\n- Evidence: npm test 5/5')
        self.assertIsNone(decision(self.stop_as(d, REV, 'Story: CART', 'Looks fine.')))
        r = self.stop_as(d, REV, 'Story: CART', '### Handoff\n- Status: done\n- Verdict: PASS\n- Evidence: clean', stop_hook_active=True)
        self.assertIsNone(r, 'no block the second time')
        self.eq([ts.get(self.story(d), 'verdicts', 'code-reviewer', 'v'), self.story(d)['tickets'][0]['status']], [None, 'done'], 'the PASS closed the ticket (verdicts compacted)')

    def test_a_ticket_that_every_gate_passed_but_its_builder_never_handed_back_as_done_is_told(self):
        d, brief = self.team(), 'Story: CART · Ticket: CART-T1\nProceed: ok'
        self.put_story(d, story())
        other = self.put_story(d, story(key='SHOP', tickets=[], issues=[]))

        def dev(status):
            self.stop_as(d, DEV, brief, f'### Handoff\n- Status: {status}\n- Evidence: x')

        def passed():
            self.stop_as(d, REV, 'Story: CART', '### Handoff\n- Status: done\n- Verdict: PASS\n- Evidence: x')
        self.spawn(d, DEV, brief)
        passed()
        self.no_match(told(self.saved(d, other)), r'CART-T1', 'its builder still runs')
        dev('needs-input')
        self.no_match(told(self.saved(d, other)), r'CART-T1', 'handed back after that PASS: nobody reviewed it')
        passed()
        self.match(told(self.saved(d, other)), r'ticket-not-built — CART-T1 still doing though every gate passed: [^\n]*needs-input', 'the next board write of the session tells it')
        self.match(told(self.run_hook('session-start', cwd=d)), r'CART-T1 still doing though every gate passed')
        self.eq(self.story(d)['tickets'][0]['status'], 'doing', 'told, not closed')
        dev('done')
        self.no_match(told(self.saved(d, other)), r'CART-T1', 'built: it waits for the review of that diff')
        dev('needs-input')
        passed()
        self.eq(self.story(d)['tickets'][0]['status'], 'done', 'a needs-input after its done changes nothing: the PASS closes it')

    def test_the_pass_that_closed_one_ticket_does_not_speak_for_the_next_one_whose_builder_asks_before_any_review(self):
        d = self.team()
        self.put_story(d, story(tickets=[tk(), tk(id='CART-T2', title='Show the discount')]))
        other = self.put_story(d, story(key='SHOP', tickets=[], issues=[]))

        def build(n, status):
            brief = f'Story: CART · Ticket: CART-T{n}\nProceed: ok'
            self.spawn(d, DEV, brief)
            self.stop_as(d, DEV, brief, f'### Handoff\n- Status: {status}\n- Evidence: x')

        def passed():
            self.stop_as(d, REV, 'Story: CART', '### Handoff\n- Status: done\n- Verdict: PASS\n- Evidence: x')
        build(1, 'done')
        passed()
        build(2, 'needs-input')
        self.eq([t['status'] for t in self.story(d)['tickets']], ['done', 'doing'])
        self.no_match(told(self.saved(d, other)), r'ticket-not-built', 'T2 was never reviewed')
        passed()
        self.match(told(self.saved(d, other)), r'ticket-not-built — CART-T2 still doing', 'reviewed after it handed back: told')

    def test_changed_files_a_project_inside_a_monorepo_sees_only_its_own_diff_with_paths_from_the_project(self):
        d = self.tmp('guard-mono-')
        for f in ('mobile/lib/a.dart', 'backend/migrations/001.sql'):
            put(join(d, f), '1\n')
        repo(d)
        for f in ('mobile/lib/a.dart', 'backend/migrations/001.sql', 'mobile/lib/auth/login.dart'):
            put(join(d, f), '2\n')
        r = ts.changed_files(join(d, 'mobile'))
        self.eq(sorted(r['files']), ['lib/a.dart', 'lib/auth/login.dart'])
        self.eq(ts.triggers_from(r['files'], {'gates': {'paths': {'dba': ['lib/a.dart']}}})['gates'], ['code-reviewer', 'security', 'dba'], 'project-relative globs match; the backend migration adds nothing')

    def test_a_builders_diff_adds_the_gates_it_calls(self):
        d = self.tmp('guard-trig-')
        put(join(d, 'a.js'), '1\n')
        repo(d)
        self.board(d)
        self.put_story(d, story())
        put(join(d, 'src', 'auth', 'login.js'), 'x\n')
        self.spawn(d, DEV, 'Story: CART · Ticket: CART-T1\nProceed: ok')
        self.stop_as(d, DEV, 'Story: CART · Ticket: CART-T1', '### Handoff\n- Status: done\n- Evidence: npm test 3/3')
        self.eq(self.story(d)['gates'], ['code-reviewer', 'security'])

    def test_gates_that_finish_together_all_keep_their_verdict(self):
        gates = ['code-reviewer', 'security', 'qa']
        for n in range(6):
            d = self.team()
            self.put_story(d, story(status='doing', gates=gates, tickets=[tk(status='doing', built=True)], issues=[]))
            tr = put(join(d, 'brief.jsonl'), jsonl([user('Story: CART')]))
            running = [subprocess.Popen([sys.executable, GUARD, 'subagent-stop'], stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL) for _ in gates]
            for g, p in zip(gates, running):
                p.stdin.write(json.dumps({'agent_type': f'technical-team:team-{g}', 'cwd': d, 'agent_transcript_path': tr, 'last_assistant_message': '### Handoff\n- **Status:** done\n- **Verdict:** `PASS`\n- **Evidence:** clean'}).encode())
                p.stdin.close()
            for p in running:
                p.wait()
            self.eq(self.story(d)['status'], 'done', f'run {n}')


class Turns(Hook):
    def test_stop_the_chat_that_takes_the_hubs_clicks_is_sent_back_once_when_its_wait_is_over_no_other_session_is(self):
        d = self.team()

        def stopped(**x):
            return self.run_hook('stop', **{'cwd': d, 'session_id': 's1', **x})

        def chat(**x):
            put(join(d, '.team/control/main.json'), {'session': 's1', 'pid': None, 'at': ts.iso(), **x})
        self.assertIsNone(stopped(), 'no hub')
        self.ok(not self.exists(d, '.team/control'), 'and none is made')
        chat()
        r = stopped()
        self.eq(r['decision'], 'block')
        self.match(r['reason'], r'wait')
        self.assertIsNone(stopped(stop_hook_active=True), 'once')
        self.assertIsNone(stopped(session_id='s2'), 'another session')
        chat(pid=os.getpid())
        self.assertIsNone(stopped(), 'it waits')
        chat(at='2026-01-01T00:00:00Z')
        self.assertIsNone(stopped(), 'let go long ago')

    def test_fail_fix_pass_not_run_the_user_accepts_asked_once_at_the_end_of_the_turn_listed_after_a_merge_closed(self):
        d, brief = self.team(), 'Story: CART · Ticket: CART-T1\nProceed: ok'
        self.put_story(d, story(gates=['code-reviewer', 'qa']))

        def stop_as(agent, first, verdict=''):
            self.stop_as(d, agent, first, f"### Handoff\n- Status: done\n{f'- Verdict: {verdict}' if verdict else '- Files: none'}\n- Evidence: x", session_id='s1')

        def build():
            self.spawn(d, DEV, brief)
            stop_as(DEV, brief)

        def stop(session='s1'):
            return self.run_hook('stop', cwd=d, session_id=session)

        def merge(command, **o):
            return told(self.run_hook('post-shell', cwd=d, tool_input={'command': command}, **o))

        def qa():
            return self.story(d)['verdicts']['qa']
        build()
        stop_as(REV, 'Story: CART', 'PASS')
        stop_as(QA, 'Story: CART', 'FAIL')
        self.assertIsNone(stop(), 'a FAIL has its fix round')
        self.match(merge('git merge feat/cart'), r'CART built, not closed: qa FAIL at round 0')
        build()
        stop_as(REV, 'Story: CART', 'PASS')
        stop_as(QA, 'Story: CART', '**PASS** (not run: save dialog (macOS))')
        self.eq(qa()['checks'], 'save dialog (macOS)')
        for v in ('PASS (not-run: e2e)', 'PASS — not run: e2e', 'PASS (e2e not run)', 'PASS [not run: e2e]', 'PASS (chưa chạy: e2e)'):
            stop_as(QA, 'Story: CART', v)
            self.eq([qa()['v'], qa()['checks']], ['NOT-RUN', 'e2e'], v)
        stop_as(QA, 'Story: CART', 'PASS (not run: save dialog)')
        self.assertIsNone(stop('s2'), 'another chat')
        self.match(stop()['reason'], r'CART built, not closed: qa did not run: save dialog')
        self.assertIsNone(stop(), 'once')
        self.match(self.run_hook('session-start', cwd=d)['systemMessage'], r'qa did not run: save dialog')
        for c in ('git pull --ff-only', 'cd x && git -C . merge b', 'gh pr merge 6 --squash', 'gh -R o/r pr merge 3', 'python3 x/control.py merge B1'):
            self.match(merge(c), r'CART built', c)
        for c in ('git merge-base a b', 'git merge --abort', 'git status', 'npm test'):
            self.eq(merge(c), '', c)
        self.eq(merge('git pull', agent_type=DEV), '', 'not a specialist')
        ts.accept_gate(join(d, '.team'), 'CART', 'qa')
        self.eq([self.story(d)['status'], self.story(d)['issues'][0]['status']], ['done', 'fixed'])
        self.eq(merge('git pull'), '')

    def test_session_start_a_commit_moves_nothing_and_leaves_no_file_an_open_issue_it_names_is_drift_an_old_workspace_is_told_to_migrate(self):
        d = self.tmp('guard-commit-')
        put(join(d, 'a.js'), '1\n')
        repo(d)

        def start():
            return self.run_hook('session-start', cwd=d)
        self.assertIsNone(start(), 'no .team/ → no-op')
        self.board(d, [{'id': 'I3', 'title': 'Total wrong', 'type': 'bug', 'status': 'open'}, {'id': 'I30', 'title': 'Other', 'type': 'bug', 'status': 'open'}], 31)
        self.put_story(d, story())
        self.assertIsNone(start(), 'no commit names anything')
        git(d, 'add', '-A')
        git(d, 'commit', '-qm', 'board')
        put(join(d, 'a.js'), '2\n')
        git(d, 'commit', '-qam', 'fix(cart): first line (I3, CART-T1)')
        self.assertIsNone(self.run_hook('post-bash', cwd=d, tool_input={'command': 'git commit -am x'}), 'no hook after git commit')
        self.match(start()['systemMessage'], r'issue-open-committed — I3 open', 'a commit naming an open issue is reported, not believed')
        self.eq(git(d, 'status', '--porcelain'), '', 'the tree is clean after a commit: no .last-commit, no hash on the board')
        self.eq(load(join(d, '.team', 'backlog.json'))['issues'][0]['status'], 'open')
        os.mkdir(join(d, '.team', 'items'))
        self.match(start()['systemMessage'], r'≤0\.43 workspace')


class TempPatch(Hook):
    """The leftover temp-patch marker."""

    def repo(self):
        d = self.tmp('guard-repo-')
        put(join(d, 'a.js'), 'const a = 1;\nconst b = 2;\n')
        put(join(d, 'NOTES.md'), '# notes\n')
        return repo(d)

    def hand(self, cwd, agent=DEV):
        return self.run_hook('pre-handback', agent_type=agent, cwd=cwd, tool_name='SubagentHandback', tool_input={'message': OK_REPORT})

    def stop(self, cwd, agent=DEV, **more):
        return self.run_hook('subagent-stop', agent_type=agent, cwd=cwd, last_assistant_message=OK_REPORT, **more)

    def test_an_added_code_line_tracked_or_untracked_refuses_the_hand_back_once_at_stop(self):
        d = self.repo()
        self.assertIsNone(self.hand(d), 'clean tree')
        put(join(d, 'a.js'), f'const a = 1;\nconst b = fake(); // {MARK}\n')
        r = self.hand(d)
        self.eq(decision(r), 'deny')
        self.match(reason(r), r'a\.js:2')
        self.match(reason(r), r'data-patching\.md')
        self.eq(self.stop(d)['decision'], 'block')
        self.assertIsNone(self.stop(d, stop_hook_active=True), 'no loop')
        put(join(d, 'a.js'), 'const a = 1;\nconst b = 2;\n')
        put(join(d, 'new.js'), f'x(); /* {MARK} */\n')
        self.match(reason(self.hand(d)), r'new\.js:1', 'untracked file')
        os.rename(join(d, 'new.js'), join(d, 'chào.js'))
        self.match(reason(self.hand(d)), r'chào\.js:1', 'a name git would quote')

    def test_markdown_team_a_removed_marker_and_a_missing_handoff_keep_their_own_outcome(self):
        d = self.repo()
        put(join(d, 'NOTES.md'), f'# notes\nrun git grep {MARK}\n')
        put(join(d, '.team/x.txt'), f'{MARK}\n')
        self.assertIsNone(self.hand(d), 'md and .team ignored')
        put(join(d, 'a.js'), f'const a = 1; // {MARK}\n')
        git(d, 'add', 'a.js')
        git(d, 'commit', '-qm', 'oops')
        put(join(d, 'a.js'), 'const a = 1;\n')
        self.assertIsNone(self.hand(d), 'removed')
        put(join(d, 'a.js'), f'const a = 1; // {MARK}\n')
        r = self.run_hook('pre-handback', agent_type=DEV, cwd=d, tool_name='SubagentHandback', tool_input={'message': 'ok'})
        self.match(reason(r), r'### Handoff', 'Handoff check stays first')

    def test_a_git_ignored_file_refuses_the_hand_back_ignored_directories_markdown_and_team_do_not(self):
        d = self.repo()
        put(join(d, '.gitignore'), '*.local.js\n*.local.md\nnode_modules/\n.team/\n')
        git(d, 'add', '.gitignore')
        git(d, 'commit', '-qm', 'ignore')
        put(join(d, 'notes.local.md'), f'{MARK}\n')
        put(join(d, '.team/x.js'), f'{MARK}\n')
        put(join(d, 'node_modules/pkg/index.js'), f'x(); // {MARK}\n')
        self.assertIsNone(self.hand(d), 'ignored markdown, .team/ and a wholly ignored directory are skipped')
        put(join(d, 'api.local.js'), f'const api = 1;\nfetch = fake; // {MARK}\n')
        r = self.hand(d)
        self.eq(decision(r), 'deny', 'ignored file')
        self.match(reason(r), r'api\.local\.js:2')
        self.no_match(reason(r), r'node_modules|\.team|notes\.local')
        self.eq(self.stop(d)['decision'], 'block')

    def test_from_a_subfolder_new_and_git_ignored_files_elsewhere_in_the_repo_are_found_too(self):
        d = self.repo()
        sub = join(d, 'src', 'ui')
        os.makedirs(sub)
        put(join(d, '.gitignore'), '*.local.js\n')
        git(d, 'add', '-A')
        git(d, 'commit', '-qm', 'ignore')
        self.assertIsNone(self.hand(sub), 'clean tree')
        for f, msg in (('new.js', "untracked, above the shell's folder"), ('api.local.js', 'git-ignored'), ('src/ui/own.js', 'its own folder, path from the repo root')):
            put(join(d, f), f'x(); // {MARK}\n')
            self.match(reason(self.hand(sub)), rf'\({re.escape(f)}:1\)', msg)
            os.unlink(join(d, f))

    def test_orchestrator_user_session_and_non_repo_cwd_are_not_touched(self):
        d = self.repo()
        put(join(d, 'a.js'), f'x(); // {MARK}\n')
        self.assertIsNone(self.hand(d, LEAD))
        self.assertIsNone(self.hand(d, ''), 'user session')
        self.assertIsNone(self.stop(d, LEAD))
        plain = self.tmp('guard-plain-')
        put(join(plain, 'a.js'), f'x(); // {MARK}\n')
        self.assertIsNone(self.hand(plain), 'not a repo')
        self.assertIsNone(self.stop(join(plain, 'missing')), 'bad cwd')

    def test_another_agents_patch_does_not_hold_back_a_gate_that_writes_no_file(self):
        d = self.repo()
        put(join(d, 'a.js'), f'x(); // {MARK}\n')
        self.assertIsNone(self.hand(d, REV))
        self.eq(decision(self.hand(d, QA)), 'deny')


if __name__ == '__main__':
    main()
