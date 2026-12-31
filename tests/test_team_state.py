"""plugins/team/tools/team_state.py: the board (stories + backlog), its write rule, events, views, documents and commands."""
import json
import os
import re
import subprocess
import sys
from copy import deepcopy
from os.path import dirname, exists, join
from unittest import skipIf

from support import ROOT, TOOL, Case, git, load, main, put, read

import team_state as ts

DEV, REV, SEC, DBA, QA = (f'technical-team:team-{r}' for r in ('developer', 'code-reviewer', 'security', 'dba', 'qa'))


def tk(**o):
    return {'id': 'CART-T1', 'title': 'Round the discount', 'owner': 'developer', 'status': 'todo', 'files': ['src/cart.js'], **o}


def story(**o):
    return {'v': 2, 'key': 'CART', 'title': 'Fix full discount total', 'status': 'todo', 'round': 0, 'gates': ['code-reviewer'], 'tickets': [tk()],
            'issues': [{'id': 'I1', 'title': 'Full discount adds a cent', 'type': 'bug', 'status': 'open', 'ticket': 'CART-T1'}], **o}


def finding(**o):
    f = {'id': 'F1', 'title': 'Off by one cent', 'by': 'code-reviewer', 'severity': 'major', 'blocking': True, 'status': 'open', 'test': 'test/cart.test.js::full', 'owner': 'CART-T1', **o}
    return {k: v for k, v in f.items() if v is not None}


def backlog(issues=(), next_issue=1, current=None, following=None):
    return {'v': 2, 'nextIssue': next_issue, 'sprint': {'current': current, 'next': following}, 'issues': list(issues)}


def template(name):
    return read(join(ROOT, 'templates', 'core', f'{name}.md'))


def spec(acs, replaces='none'):
    doc = re.sub(r'- AC1:.*', lambda m: acs, template('STORY'), count=1)
    return re.sub(r'(### Replaces\n).*', lambda m: m[1] + replaces, doc, count=1)


def problems(*args):
    return '\n'.join(ts.doc_problems(*args))


class Board(Case):
    def team(self, b=None):
        team = join(self.tmp('tt-state-'), '.team')
        os.makedirs(join(team, 'stories'))
        ts.write_backlog(team, b or ts.empty_backlog())
        return team

    def load(self, team, key='CART'):
        return load(ts.story_path(team, key))

    def refuses(self, rx, fn, *args, **kw):
        with self.assertRaisesRegex(Exception, rx):
            fn(*args, **kw)


class Schema(Board):
    def test_a_minimal_story_and_backlog_are_valid_ids_owners_limits_and_blocking_tests_are_enforced(self):
        self.eq(ts.validate_story(story(), '/x/stories/CART.json'), [])
        self.eq(ts.validate_backlog(ts.empty_backlog()), [])
        for o, rx in [({'v': 1}, r'v must be 2'), ({'title': 'one two three four five six seven eight nine'}, r'title: ≤8 words'), ({'tickets': [tk(id='SHOP-T1')]}, r'id CART-T<n>'),
                      ({'tickets': [tk(owner='qa')]}, r'owner one of developer, dba, devops'), ({'tickets': [tk(), tk()]}, r'unique'), ({'findings': [finding(test='')]}, r'blocking finding needs test'),
                      ({'findings': [finding(owner='SHOP-T1')]}, r'owner: a ticket of this story'), ({'gates': ['writer']}, r'gates'),
                      ({'issues': [{'id': 'X1', 'title': 't', 'type': 'bug', 'status': 'open'}]}, r'id: I<n>')]:
            self.match('\n'.join(ts.validate_story(story(**o))), rx)
        self.match('\n'.join(ts.validate_story(story(), '/x/stories/SHOP.json')), r'file name must be CART\.json')
        self.match('\n'.join(ts.validate_backlog({**ts.empty_backlog(), 'sprint': {'current': {'id': 'sprint-1'}}})), r'sprint\.current')

        def iss(**o):
            return ','.join(ts.validate_issue({'id': 'I1', 'title': 't', 'type': 'bug', 'status': 'open', **o}))
        self.eq(iss(files=['src/a.js:3'], depends=['I2'], accept='the total is right'), '')
        self.match(iss(files='src/a.js'), r'files: a list of paths')
        self.match(iss(depends=['I1']), r'depends: a list of other issue IDs')

    def test_the_bar_an_issue_nobody_asked_for_needs_what_was_seen_and_whom_it_hurts(self):
        def at(known=(), **o):
            i = {'id': 'I1', 'title': 't', 'type': 'bug', 'status': 'new', 'severity': 'minor', 'source': 'CART#F1', **o}
            return '\n'.join(ts.check_write(ts.empty_backlog(), {**ts.empty_backlog(), 'issues': [i]}, set(known)))
        ok = {'seen': 'cart.test.js::full discount fails', 'hurts': 'a buyer pays one cent too much'}
        self.eq(at(**ok), '')
        self.match(at(hurts=ok['hurts']), r'no `seen`')
        self.match(at(seen=ok['seen']), r'no `hurts`')
        self.match(at(**ok, severity='trivial'), r'trivial')
        for t in ('debt', 'enhancement'):
            self.match(at(**ok, type=t), r'only when the user asked')
        self.eq(at(type='check', hurts=ok['hurts']), '')
        self.eq(at(type='risk'), '')
        self.eq(at(type='debt', severity='trivial', source='user, notes.md'), '', 'the user asked')
        self.match(at(source='CART review, user 2026-12-10'), r'below the bar', "a gate's finding is not the user's request")
        self.eq(at(['I1']), '', 'an issue already on the board only moves')

    def test_story_status_is_derived_from_its_tickets(self):
        self.eq(ts.story_status({'tickets': []}), 'todo')
        for statuses, want in [(('todo', 'todo'), 'todo'), (('todo', 'done'), 'doing'), (('doing', 'blocked'), 'blocked'), (('done', 'done'), 'done')]:
            self.eq(ts.story_status({'tickets': [tk(id=f'CART-T{n + 1}', status=x) for n, x in enumerate(statuses)]}), want)

    def test_check_write_statuses_verdicts_and_closed_are_the_hooks_plan_fields_and_triage_statuses_are_the_writers(self):
        def w(fn):
            a = deepcopy(story())
            fn(a)
            return '\n'.join(ts.check_write(story(), a))
        self.eq(w(lambda a: (a.update(next='Build CART-T1'), a['tickets'].append(tk(id='CART-T2')))), '')
        self.match(w(lambda a: a.update(round=1)), r'story round 0 → 1: the hook counts fix batches')
        self.match(w(lambda a: a['tickets'][0].update(status='done')), r'CART-T1 status todo → done')
        self.match(w(lambda a: a.update(status='done')), r'story status')
        self.match(w(lambda a: a.update(verdicts={'code-reviewer': {'v': 'PASS', 'round': 0}})), r'story verdicts: written by the hook')
        self.match(w(lambda a: a['tickets'].append(tk(id='CART-T2', status='doing'))), r'a new ticket starts todo')
        self.match(w(lambda a: a['issues'][0].update(status='fixed')), r"in-progress and fixed are the hook's")
        self.eq(w(lambda a: a['issues'][0].update(status='needs-info')), '', 'a triage status')
        self.match(w(lambda a: a['issues'][0].update(closed='2026-12-07')), r'I1 closed: written by the hook')
        doing = story(tickets=[tk(status='doing')])
        self.match('\n'.join(ts.check_write(doing, {**doing, 'tickets': []})), r'only a todo ticket can be removed')
        self.match('\n'.join(ts.check_write(None, story(status='doing'))), r'a new story starts with status todo')

    def test_check_write_a_new_blocking_finding_needs_file_line_and_a_scenario_one_already_there_or_non_blocking_does_not(self):
        def w(f, before=None):
            before = before or story()
            return '\n'.join(ts.check_write(before, {**before, 'findings': [f]}))
        self.match(w(finding()), r'F1: a blocking finding needs file \(path:line\)\nF1: a blocking finding needs detail')
        self.match(w(finding(file='src/cart.js', detail='100% off gives 0.01, not 0')), r'needs file')
        self.eq(w(finding(file='src/cart.js:42', detail='100% off gives 0.01, not 0')), '')
        self.eq(w(finding(file='src/cart.js:42', detail='x reads another user cart', test='api.js:10 → cart.js:42')), '', 'the call path is evidence')
        self.eq(w(finding(blocking=False, test=None)), '')
        self.eq(w(finding(status='fixed'), story(findings=[finding()])), '', 'written before the rule: its status still moves')
        self.match(w(finding(), story(findings=[finding(blocking=False)])), r'needs file', 'turned blocking')

    def test_derive_key_readable_never_taken_never_a_digit_suffix(self):
        taken, keys = set(), []
        for slug in ('cart-checkout', 'cart-charges', 'cart-chosen', 'store-banner'):
            keys.append(ts.derive_key(slug, taken))
            taken.add(keys[-1])
        self.eq(keys, ['CART', 'CARTCH', 'CARCHO', 'STOR'])
        self.assertIsNone(ts.derive_key('cart', taken), 'nothing free → no invented key')
        self.eq(ts.derive_key('2fa-setup'), 'FA2')

    def test_merge_backlog_per_field_by_id_taken_off_stays_off_two_different_values_or_one_new_id_twice_stop(self):
        def i(iid, **x):
            return {'id': iid, 'title': iid, **x}

        def b(issues, n=5):
            return backlog(issues, n)
        base = b([i('I1'), i('I2'), i('I3', priority='P3', area='A')])
        m = ts.merge_backlog(base, b([i('I2'), i('I3', priority='P1', area='A')], 6), b([i('I1'), i('I3', priority='P3', area='B'), i('I6')], 7))
        self.eq(m['issues'], [i('I3', priority='P1', area='B'), i('I6')])
        self.eq(m['nextIssue'], 7)
        self.refuses(r'I3\.priority', ts.merge_backlog, base, b([i('I3', priority='P1')]), b([i('I3', priority='P2')]))
        self.refuses(r'I5', ts.merge_backlog, base, b([i('I5')]), b([i('I5', title='other')]))


class Events(Board):
    def test_round_the_first_builder_done_after_a_fail_is_a_new_batch_its_others_are_not_a_done_after_a_pass_drops_it(self):
        team = self.team()
        ts.write_story(team, story(tickets=[tk(), tk(id='CART-T2', files=['src/tax.js'])]))

        def build(n):
            ts.on_spawn(team, agent=DEV, ticket=f'CART-T{n}')
            return ts.on_handoff(team, agent=DEV, ticket=f'CART-T{n}', status='done')

        def review(verdict):
            return ts.on_handoff(team, agent=REV, story='CART', status='done', verdict=verdict)
        build(1)
        build(2)
        self.eq(self.load(team)['round'], 0, 'the first build is no fix batch')
        review('FAIL')
        ts.on_spawn(team, agent=DEV, ticket='CART-T1')
        ts.on_handoff(team, agent=DEV, ticket='CART-T1', status='blocked')
        self.eq(self.load(team)['round'], 0, 'blocked is no batch')
        self.assertIn('CART round 1 of 3', build(1))
        build(2)
        self.eq(self.load(team)['round'], 1, 'one batch, two builders')
        review('FAIL')
        build(1)
        review('FAIL')
        build(1)
        s = self.load(team)
        self.eq(s['round'], 3)
        s['findings'] = [finding()]
        self.ok(ts.is_capped(s), 'the cap is reached without the orchestrator counting')
        s['gates'], s['findings'] = ['code-reviewer', 'security'], []
        ts.write_story(team, s)
        review('PASS')
        build(1)
        self.eq([self.load(team)['round'], ts.get(self.load(team), 'verdicts', 'code-reviewer')], [3, None], 'built after the PASS: reviewed again, no new round')

    def test_close_fixed_findings_go_unfixed_ones_stay_in_the_story_and_the_sprint_archive(self):
        team = self.team()

        def f(fid, **o):
            return finding(id=fid, file='src/cart.js:42', **o)
        ts.write_story(team, story(tickets=[tk(status='doing', built=True)],
                                   findings=[f('F1', status='fixed'), f('F2', status='rejected'), f('F3', status='deferred'), f('F4', blocking=False), f('F5', blocking=False, status='fixed')]))
        ts.on_handoff(team, agent=REV, story='CART', status='done', verdict='PASS')
        s = self.load(team)
        self.eq(s['status'], 'done')
        self.eq([x['id'] for x in s['findings']], ['F2', 'F3', 'F4'])
        self.eq(ts.validate_story(s), [])
        self.eq(load(ts.backlog_path(team))['issues'], [], 'none becomes an issue')
        sprint = ts.close_sprint(team)['sprint']
        lines = [json.loads(x) for x in read(join(team, 'archive', f'{sprint}.jsonl')).strip().split('\n')]
        self.eq([[x['id'], x['status'], x['file']] for x in lines if x.get('type') == 'finding'],
                [['CART#F2', 'rejected', 'src/cart.js:42'], ['CART#F3', 'deferred', 'src/cart.js:42'], ['CART#F4', 'open', 'src/cart.js:42']])

    def test_spawn_doing_handoff_blocked_done_is_built_every_gate_pass_at_the_round_closes_fail_reopens(self):
        team = self.team()
        ts.write_story(team, story(gates=['code-reviewer', 'security']))

        def first():
            return self.load(team)['tickets'][0]
        self.eq(ts.on_spawn(team, agent=REV, ticket='CART-T1'), [], 'a gate is not a builder')
        self.eq(ts.on_spawn(team, agent=DEV, ticket='CART-T1'), ['CART-T1 todo → doing', 'I1 → in-progress'])
        self.match(ts.on_spawn(team, agent=DEV, ticket='CART-T7')[0], r'not a ticket')
        ts.on_handoff(team, agent=DEV, ticket='CART-T1', status='blocked')
        self.eq([first()['status'], self.load(team)['status']], ['blocked', 'blocked'])
        ts.on_spawn(team, agent=DEV, ticket='CART-T1')
        ts.on_handoff(team, agent=DEV, ticket='CART-T1', status='done')
        self.assertIs(first()['built'], True)
        ts.on_handoff(team, agent=REV, story='CART', status='done', verdict='PASS')
        self.eq(first()['status'], 'doing', 'security has not passed yet')
        ts.write_story(team, {**self.load(team), 'findings': [finding(by='security')], 'round': 1})
        ts.on_handoff(team, agent=SEC, story='CART', status='done', verdict='FAIL')
        self.assertIs(first()['built'], False, 'FAIL: the owner of the open finding builds again')
        f = self.load(team)
        f['findings'][0]['status'] = 'fixed'
        ts.write_story(team, f)
        ts.on_spawn(team, agent=DEV, ticket='CART-T1')
        ts.on_handoff(team, agent=DEV, ticket='CART-T1', status='done')
        ts.on_handoff(team, agent=SEC, story='CART', status='done', verdict='PASS')
        self.eq(first()['status'], 'doing', 'the reviewer PASS was at round 0, this is round 1: the fix diff is unreviewed')
        out = ts.on_handoff(team, agent=REV, story='CART', status='done', verdict='PASS', now=ts.ms_of('2026-12-08T10:00:00Z'))
        self.assertIn('CART-T1 doing → done', out)
        self.assertIn('CART done', out)
        done = self.load(team)
        self.eq([done['status'], done['closed'], done['tickets'][0]['closed'], done['issues'][0]['status']], ['done', '2026-12-08', '2026-12-08', 'fixed'])
        self.ok('findings' not in done and 'verdicts' not in done and 'built' not in done['tickets'][0], 'compacted')
        ts.on_handoff(team, agent=REV, story='CART', ticket='CART-T1', status='done', verdict='FAIL')
        self.eq(first()['status'], 'doing', 'a FAIL on a done ticket reopens it')

    def test_a_migration_dba_built_waits_for_a_dba_gate_of_its_own(self):
        team = self.team()
        ts.write_story(team, story(gates=['code-reviewer', 'dba'], tickets=[tk(owner='dba')]))
        ts.on_spawn(team, agent=DBA, ticket='CART-T1')
        ts.on_handoff(team, agent=DBA, ticket='CART-T1', story='CART', status='done', verdict='PASS')
        self.assertIs(self.load(team)['tickets'][0]['built'], True)
        ts.on_handoff(team, agent=REV, story='CART', status='done', verdict='PASS')
        self.eq(self.load(team)['tickets'][0]['status'], 'doing', "the builder's own PASS is no gate")
        ts.on_handoff(team, agent=DBA, story='CART', status='done', verdict='PASS')
        self.eq(self.load(team)['status'], 'done')

    def test_drop_the_user_ends_a_story_with_nothing_to_fix_tickets_dropped_issues_closed_story_done_and_compact(self):
        team = self.team(backlog([{'id': 'I3', 'title': 'Snackbar unseen after dialer', 'type': 'bug', 'status': 'open'}], 4))
        s0 = ts.from_issue(team, 'I3')
        self.eq([s0['step'], s0['next']], ['intake', 'intake: the contract; then the debugger, or the owner when the cause is shown'])
        self.match(ts.spawn_block(team, 'I3-T1'), r'no contract\.accept', 'no builder before the contract')
        ts.on_spawn(team, agent=DEV, ticket='I3-T1')
        self.refuses(r'drop as one of', ts.drop_story, team, 'I3', 'fixed')
        self.assertIn('I3 done (dropped as not-a-bug)', ts.drop_story(team, 'I3', 'not-a-bug'))
        s = self.load(team, 'I3')
        self.eq([s['status'], s['tickets'][0]['status'], s['issues'][0]['status'], 'next' in s, bool(s['closed'])], ['done', 'dropped', 'not-a-bug', False, True])
        self.eq(ts.validate_story(s, ts.story_path(team, 'I3')), [])
        self.eq(ts.plan_problems(s), [], 'a dropped ticket needs no files')
        self.refuses(r'already done', ts.drop_story, team, 'I3', 'wontfix')
        self.no_match(read(join(team, 'TASKS.md')), r'\| \[[A-Z-]+\] I3 \|.*\| doing \|', 'not running any more')

    def test_accept_the_users_pass_for_a_not_run_gate_closes_the_story_and_re_renders_tasks_md(self):
        team = self.team()
        ts.write_story(team, story(status='doing', gates=['code-reviewer', 'qa'], tickets=[tk(status='doing', built=True)], verdicts={'code-reviewer': {'v': 'PASS', 'round': 0}}))
        ts.render_team(team)
        self.match(read(join(team, 'TASKS.md')), r'CART', 'running before accept')
        self.eq(ts.accept_gate(team, 'CART', 'qa'), ['CART qa PASS at round 0', 'CART-T1 doing → done', 'CART done'])
        self.eq(self.load(team)['status'], 'done')
        self.eq([d for d in ts.drift_team(team, commits=[]) if d['kind'] == 'view-stale'], [], 'the view matches the board')

    def test_not_run_replaces_a_fail_closes_nothing_is_asked_about_once_by_its_own_session_and_closes_on_accept(self):
        team = self.team()
        ts.write_story(team, story(gates=['code-reviewer', 'qa']))

        def build():
            ts.on_spawn(team, agent=DEV, ticket='CART-T1')
            ts.on_handoff(team, agent=DEV, ticket='CART-T1', status='done')

        def gate(agent, verdict, **o):
            return ts.on_handoff(team, agent=agent, story='CART', status='done', verdict=verdict, session='s1', **o)

        def left():
            return ts.unclosed(ts.read_board(team))
        self.eq(left(), [], 'nothing started')
        ts.on_spawn(team, agent=DEV, ticket='CART-T1')
        self.eq(left(), [], 'its first build still runs')
        build()
        gate(REV, 'PASS')
        gate(QA, 'FAIL')
        self.match(','.join(left()[0]['why']), r'qa FAIL at round 0')
        build()
        gate(QA, 'NOT-RUN', checks='save dialog')
        s = self.load(team)
        self.eq([s['verdicts']['qa']['v'], s['verdicts']['qa']['checks'], s['status']], ['NOT-RUN', 'save dialog', 'doing'])
        self.eq(ts.ask_not_run(team, 's1'), [], "the reviewer has not seen this round: not the user's turn yet")
        self.match(','.join(left()[0]['why']), r'code-reviewer has not seen round 1')
        gate(REV, 'PASS')
        self.eq(self.load(team)['status'], 'doing')
        self.eq(ts.ask_not_run(team, 's2'), [], 'another session is left alone')
        self.match(ts.ask_not_run(team, 's1')[0], r'CART built, not closed: qa did not run: save dialog → ask the user: accept \(`team_state\.py accept CART qa`\)')
        self.eq(ts.ask_not_run(team, 's1'), [], 'once')
        self.match(ts.report(team)['unclosed'][0], r'save dialog', 'the report still names it')
        self.assertIn('CART done', ts.accept_gate(team, 'CART', 'qa'))
        self.eq([self.load(team)['status'], left()], ['done', []])

    def test_accept_trivial_qa_passes_without_a_run_once_the_reviewer_passed_the_reason_stays_the_next_build_ends_it(self):
        team = self.team()
        ts.write_story(team, story(gates=['code-reviewer', 'security', 'qa']))

        def build():
            ts.on_spawn(team, agent=DEV, ticket='CART-T1')
            ts.on_handoff(team, agent=DEV, ticket='CART-T1', status='done')

        def gate(agent, verdict, **o):
            return ts.on_handoff(team, agent=agent, story='CART', status='done', verdict=verdict, **o)

        def cli(*args):
            r = subprocess.run([sys.executable, TOOL, 'accept', *args, team], stdout=subprocess.PIPE, stderr=subprocess.PIPE, encoding='utf-8')
            return r.returncode, r.stdout + r.stderr

        def refused(rx, *args):
            before = self.load(team)
            code, text = cli(*args)
            self.eq(code, 1, text)
            self.match(text, rx)
            self.eq(self.load(team), before, 'nothing written')
        trivial = ('CART', 'qa', '--trivial', 'label text only; used in one screen')
        build()
        refused(r'code-reviewer has not passed CART at round 0', *trivial)
        gate(REV, 'PASS')
        refused(r'needs a reason', 'CART', 'qa', '--trivial', '  ')
        for args in (('CART', 'security', '--trivial', 'text only'), ('CART', 'code-reviewer', '--trivial', 'text only')):
            refused(r'qa only', *args)
        refused(r'NOPE is not an open story', 'NOPE', *trivial[1:])
        gate(QA, 'FAIL')
        refused(r'qa said FAIL at round 0', *trivial)

        build()
        refused(r'code-reviewer has not passed CART at round 1', *trivial)
        gate(REV, 'PASS')
        code, text = cli(*trivial)
        self.eq(code, 0, text)
        self.match(text, r'CART qa PASS at round 1, trivial: label text only')
        s = self.load(team)
        self.eq([s['status'], s['verdicts']['qa']], ['doing', {'v': 'PASS', 'round': 1, 'trivial': trivial[3]}], 'security has not run: no other gate is skipped')

        gate(SEC, 'FAIL')
        build()
        self.assertNotIn('qa', self.load(team)['verdicts'], 'the fix is another diff')
        gate(SEC, 'PASS')
        gate(REV, 'PASS')
        self.eq(self.load(team)['status'], 'doing', 'qa is due again')
        self.assertIn('CART done', cli(*trivial)[1])
        s = self.load(team)
        self.eq([s['status'], s['decisions'][-1]['by'], s['decisions'][-1]['text']], ['done', 'orchestrator', f'qa not run, trivial change: {trivial[3]}'], 'the reason outlives the close')
        self.eq(ts.validate_story(s), [])
        refused(r'CART is not an open story', *trivial)

    def test_accept_trivial_never_replaces_the_users_yes_to_a_check_that_could_not_run(self):
        team = self.team()
        ts.write_story(team, story(gates=['code-reviewer', 'qa'], tickets=[tk(status='doing', built=True)]))
        ts.on_handoff(team, agent=REV, story='CART', status='done', verdict='PASS')
        ts.on_handoff(team, agent=QA, story='CART', status='done', verdict='NOT-RUN', checks='save dialog', session='s1')
        self.refuses(r"save dialog.*user's call", ts.accept_trivial, team, 'CART', 'text only')
        self.match(ts.ask_not_run(team, 's1')[0], r'accept CART qa', 'still asked')
        r = subprocess.run([sys.executable, TOOL, 'accept', 'CART', 'qa', team], stdout=subprocess.PIPE, encoding='utf-8')
        self.match(r.stdout, r'CART done')
        self.assertNotIn('decisions', self.load(team), 'the plain accept is as before')

    def test_unclosed_a_ticket_fixed_without_a_builder_after_a_fail_is_named_a_story_with_a_todo_ticket_is_just_in_progress(self):
        team = self.team()

        def why(**o):
            ts.write_story(team, story(**o))
            return ' · '.join(w for u in ts.unclosed(ts.read_board(team)) for w in u['why'])
        self.match(why(tickets=[tk(status='doing', built=False)], verdicts={'code-reviewer': {'v': 'PASS', 'round': 0}}), r'^CART-T1: no builder handed it back')
        self.match(why(tickets=[tk(status='blocked')]), r'CART-T1 blocked · code-reviewer has not run')
        self.eq(why(tickets=[tk(status='doing', built=True), tk(id='CART-T2')]), '')

    def test_spawn_block_a_part_marked_recheck_stops_the_build_until_its_date_is_back(self):
        team = self.team()
        ts.write_story(team, story(contract={'scope': 'x', 'accept': ['t::a'], 'out': ['y']}))

        def approve(design):
            put(join(team, 'work', 'CART.md'), re.sub(r'(?m)^Approved:.*$', f'Approved: spec 2026-12-25 · design {design} · screens none', template('STORY')))
        approve('recheck')
        self.match(ts.spawn_block(team, 'CART-T1'), r'design recheck')
        approve('2026-12-25')
        self.assertIsNone(ts.spawn_block(team, 'CART-T1'))


class Diff(Board):
    def test_note_outside_a_folder_a_glob_another_ticket_of_the_story_and_an_accept_test_count_as_listed(self):
        team = self.team()

        def plan(files):
            tickets = [{'id': f'CART-T{n}', 'title': 'x', 'owner': 'developer', 'status': 'doing', 'files': f} for n, f in ((1, files), (2, ['src/b.js']))]
            put(ts.story_path(team, 'CART'), {'v': 2, 'key': 'CART', 'title': 'x', 'status': 'doing', 'contract': {'scope': 'x', 'accept': ['checks/cart.js::total'], 'out': ['y']}, 'tickets': tickets})
        plan(['src/cart/', 'lib/*.js:12', 'src/a.js:3-9'])
        files = ['src/cart/x.js', 'src/cartoon.js', 'src/a.js', 'src/b.js', 'checks/cart.js', 'package-lock.json', '.team/backlog.json']
        ts.note_outside(team, 'CART-T1', files)
        self.eq(self.load(team)['tickets'][0]['outside'], ['src/cartoon.js'])
        plan([])
        self.eq(ts.note_outside(team, 'CART-T1', files), [], 'a ticket with no files: no opinion (the plan check says so)')

    def test_triggers_each_gate_and_agent_fires_on_its_paths_and_not_on_look_alikes_tests_or_docs(self):
        def t(f, new_files=None):
            return ts.triggers_from([f], {}, new_files)
        fire = {'src/auth/login.ts': 'security', 'api/payments/refund.js': 'security', '.env.example': 'security', 'server/upload.ts': 'security',
                'prisma/schema.prisma': 'dba', 'db/migrations/0003_add_tax.sql': 'dba', 'src/models/order.py': 'dba',
                'src/screens/Cart.tsx': 'qa', 'app/api/route.ts': 'qa', 'lib/navigation/router.dart': 'qa', 'src/features/generator/SessionPage.tsx': 'qa', 'src/features/x/ResultView.tsx': 'qa', 'lib/cart/cart_screen.dart': 'qa',
                'Dockerfile': 'devops', '.github/workflows/ci.yml': 'devops', 'src/routes/users.ts': 'writer', 'package.json': 'writer'}
        for f, agent in fire.items():
            self.assertIn(agent, [*t(f)['gates'], *t(f)['suggest']], f)
        for f in ('src/author.ts', 'src/cart.js', 'src/components/Button.tsx', 'src/components/Preview.tsx', 'src/pageSize.ts', 'test/auth.test.js', 'src/auth/login.test.ts', 'docs/auth.md', '.team/stories/AUTH.json', 'README.md'):
            self.eq(t(f), {'gates': ['code-reviewer'], 'suggest': [], 'why': {}}, f'{f} calls nothing')
        self.eq(t('src/screens/Cart.tsx', set())['suggest'], [], 'designer only for a new screen')
        self.eq(t('src/screens/Cart.tsx', {'src/screens/Cart.tsx'})['suggest'], ['designer'])
        cfg = {'gates': {'always': ['qa'], 'never': ['dba'], 'paths': {'security': ['src/legacy/**']}}}
        self.eq(ts.triggers_from(['src/legacy/a/b.js', 'prisma/schema.prisma'], cfg)['gates'], ['code-reviewer', 'security', 'qa'])
        self.eq(ts.validate_config(cfg), [])
        self.match('\n'.join(ts.validate_config({'gates': {'never': ['code-reviewer'], 'paths': {'cto': ['x']}}})), r'code-reviewer always runs[\s\S]*gates\.paths\.cto')

    def test_apply_triggers_the_diff_adds_gates_not_the_skipped_ones_and_suggestions_gates_are_removed_only_through_skip(self):
        team = self.team()
        ts.write_story(team, story(skip=['qa']))
        out = ts.apply_triggers(team, 'CART', ['src/auth/login.ts', 'src/screens/Login.tsx', 'Dockerfile'], set())
        self.eq(out, ['CART gate +security (src/auth/login.ts)', 'CART consider devops (Dockerfile)'])
        s = self.load(team)
        self.eq([s['gates'], s['suggest']], [['code-reviewer', 'security'], ['devops']])
        self.eq(ts.apply_triggers(team, 'CART', ['src/auth/login.ts'], set()), [], 'once')
        self.match('\n'.join(ts.check_write(s, {**s, 'gates': ['code-reviewer']})), r'gate security removed: only the user')
        self.eq(ts.check_write(s, {**s, 'gates': ['code-reviewer'], 'skip': ['qa', 'security']}), [])
        self.match('\n'.join(ts.validate_story(story(skip=['code-reviewer']))), r'never code-reviewer')
        self.match('\n'.join(ts.validate_story(story(contract={'scope': 'x', 'accept': []}))), r'contract\.accept')
        self.eq(ts.validate_story(story(contract={'scope': 'Full discount totals 0', 'accept': ['test/cart.test.js::100% off is 0'], 'out': ['coupons']})), [])

    def test_note_folders_a_new_folder_beside_the_ones_the_tree_shows_is_noted_a_deeper_known_drawn_or_hidden_one_is_not(self):
        team = self.team()
        root, doc = dirname(team), join(team, 'ARCHITECTURE.md')
        tree = '\n'.join(['shop/', '├── src/            code', '│   ├── cart/       the cart', '│   └── tax/', '├── packages/', '│   └── <name>/', '└── infra/'])
        put(doc, re.sub(r'(## Structure\n```\n)[\s\S]*?(\n```)', lambda m: m[1] + tree + m[2], template('ARCHITECTURE'), count=1))
        self.eq(ts.tree_folders(read(doc), root), ['src', 'src/cart', 'src/tax', 'packages', 'packages/<name>', 'infra'])
        ts.write_story(team, story())
        put(join(root, 'src/old/a.js'), 'x')
        git(root, 'init', '-q')
        git(root, 'add', '-A')
        git(root, 'commit', '-qm', 'x')
        added = ['src/pay/a.js', 'src/pay/ui/b.js', 'src/cart/ui/c.js', 'src/old/b.js', 'packages/x/a.js', 'infra/aws/a.tf', 'web/a.js', '.github/a.yml', 'src/other/a.js']
        ts.note_folders(team, 'CART', added, lambda f: 'other' not in f)
        self.eq(self.load(team)['folders'], ['src/pay/', 'web/'])
        put(join(root, 'src/pay/a.js'), 'x')
        ts.note_folders(team, 'CART', {'src/cart/b.js'})
        self.eq(self.load(team)['folders'], ['src/pay/'], 'another builder keeps what is still there')
        put(doc, read(doc).replace('└── tax/', '└── pay/'))
        ts.note_folders(team, 'CART', set())
        self.assertNotIn('folders', self.load(team), 'drawn: gone')


class Views(Board):
    def test_tasks_md_has_the_sprint_progress_running_questions_and_every_story_issues_md_every_issue_by_priority(self):
        team = self.team(backlog([{'id': 'I5', 'title': 'Slow list', 'type': 'debt', 'status': 'open', 'priority': 'P3'}, {'id': 'I7', 'title': 'VAT off', 'type': 'bug', 'status': 'open', 'priority': 'P1', 'escaped': 'TAX'}],
                                 9, {'id': 'S2', 'goal': 'Checkout', 'start': '2026-12-01', 'end': '2026-12-14'}))
        ts.write_story(team, story(area='SHOP', step='review', round=3, findings=[finding()], questions=[{'q': 'Round up or down?'}],
                                   tickets=[tk(status='doing', sprint='S2'), tk(id='CART-T2', title='Add a test', status='done', sprint='S2')]))
        ts.render_team(team)
        tasks, issues = read(join(team, 'TASKS.md')), read(join(team, 'ISSUES.md'))
        self.assertIn(ts.GENERATED, tasks)
        self.match(tasks, r'Sprint \*\*S2\*\* · 2026-12-01 → 2026-12-14 · Checkout · 1/2 tickets done')
        self.match(tasks, r'## Running\n\n[^\n]+\n[^\n]+\n\| \[SHOP\] CART \| Fix full discount total \| blocked \(cap\) \| review \| 3 of 3 \| F1 \|')
        self.match(tasks, r'## Waiting on the user\n\n- CART: Round up or down\?')
        self.match(tasks, r'\| CART-T1 \| Round the discount \| developer \| doing \(F1\) \| S2 \|')
        self.no_match(tasks, r'(?i)\bEst\b|estimate', 'no estimates')
        self.match(issues, r'Next ID: I9')
        self.ok(issues.index('| I7 |') < issues.index('| I5 |') < issues.index('| I1 |'), 'P1, P3, then untriaged')
        self.match(issues, r'\| I7 \|[^\n]*\| escaped TAX \|')
        self.match(issues, r'\| I1 \|[^\n]*\| open \| CART \|')
        self.eq(ts.drift_team(team, commits=[]), [], 'a board just rendered has no drift')

    def test_report_and_stalled_done_doing_blocked_sprint_progress_and_signals(self):
        team = self.team(backlog([{'id': 'I2', 'title': 'Payment provider may change', 'type': 'risk', 'status': 'open'}], 3, {'id': 'S1', 'end': '2026-12-01'}))
        ts.write_story(team, story(tickets=[tk(status='doing', sprint='S1'), tk(id='CART-T2', status='blocked', sprint='S1'), tk(id='CART-T3', status='done', sprint='S1')]))
        r = ts.report(team, ts.now_ms() + 25 * ts.HOUR)
        self.eq([r['doing'], r['blocked'], r['done'], r['sprint']['done'], r['sprint']['total']], [['CART-T1'], ['CART-T2'], ['CART-T3'], 1, 3])
        self.eq([x['ticket'] for x in r['stalled']], ['CART-T1'])
        self.eq(len(r['signals']), 4, 'blocked, stalled, sprint ended, open risk')
        self.eq(ts.report(team)['stalled'], [], 'touched just now')

    def test_drift_views_edited_by_hand_a_status_that_disagrees_a_done_ticket_with_a_blocker_ids_a_committed_open_issue(self):
        team = self.team(backlog([{'id': 'I1', 'title': 'Dup id', 'type': 'bug', 'status': 'open'}], 1))
        put(ts.story_path(team, 'CART'), story(findings=[finding()], tickets=[tk(status='done')]))
        put(join(team, 'TASKS.md'), 'by hand\n')
        kinds = sorted(p['kind'] for p in ts.drift_team(team, commits=[{'hash': 'abc1234', 'subject': 'fix: I1 total'}]))
        self.eq(kinds, ['duplicate-id', 'issue-open-committed', 'issue-open-committed', 'next-id', 'story-status', 'ticket-done-blocker', 'view-stale'])
        self.eq([p for p in ts.drift_team(self.team(), commits=[]) if p['kind'] != 'view-stale'], [])

    def test_plan_problems_files_unknown_and_self_dependencies_cycles_overlap_and_order_in_a_parallel_group(self):
        for tickets, want in [([tk()], []), ([tk(files=[])], ['files']), ([tk(depends=['CART-T1', 'CART-T9'])], ['self-dependency', 'unknown-dependency']),
                              ([tk(depends=['CART-T2']), tk(id='CART-T2', files=['b'], depends=['CART-T1'])], ['cycle']),
                              ([tk(group='A', files=['src/']), tk(id='CART-T2', group='A', files=['src/cart.js'])], ['file-overlap']),
                              ([tk(group='A'), tk(id='CART-T2', group='A', files=['b'], depends=['CART-T1'])], ['dependency-order'])]:
            self.eq(sorted(p['rule'] for p in ts.plan_problems(story(tickets=tickets))), want)

    def test_plan_problems_an_ac_of_the_spec_that_is_in_no_live_ticket_is_one_warning(self):
        three = spec('- AC1: a → b\n- AC2: c → d\n- AC3: e → f')

        def got(tickets, text=three):
            return ts.plan_problems(story(tickets=tickets), text)

        def one(detail):
            return [{'ticket': 'CART', 'rule': 'uncovered-ac', 'detail': detail}]
        self.eq(got([tk(acs=['AC1', 'AC2']), tk(id='CART-T2', files=['b'], acs=['AC3'])]), [])
        self.eq(got([tk(acs=['AC1', 'AC3'])]), one('AC2 in no ticket'))
        self.eq(got([tk(acs=['AC1'])]), one('AC2, AC3 in no ticket'))
        self.eq(got([tk(acs=['AC10'])], spec('- AC1: a → b')), one('AC1 in no ticket'))
        self.eq(got([tk()], ''), [])
        self.eq(ts.plan_problems(story()), [], 'no spec')
        self.eq(got([]), [])
        self.eq(got([tk(status='dropped')]), [])
        self.eq(got([tk(acs=['AC1', 'AC2']), tk(id='CART-T2', status='dropped', acs=['AC3'])]), one('AC3 in no ticket'))
        self.eq(got([tk(status='done', acs=['AC1'])]), [], 'a done story is silent')
        self.eq(got([tk(acs=['AC1', 'AC2'])], three.replace('\n', '\r\n')), one('AC3 in no ticket'))

        team = self.team()
        ts.write_story(team, story(tickets=[tk(acs=['AC1'])]))
        self.eq(ts.spec_text(team, 'CART'), '')
        put(join(team, 'work', 'CART.md'), three)
        self.eq(ts.spec_text(team, 'CART'), three)
        r = subprocess.run([sys.executable, TOOL, 'check', team], stdout=subprocess.PIPE, stderr=subprocess.PIPE, encoding='utf-8')
        self.ok(r.returncode)
        self.match(r.stdout, r'CART\.json: CART uncovered-ac: AC2, AC3 in no ticket')


class Moves(Board):
    def test_from_issue_makes_a_one_ticket_story_close_sprint_archives_done_work_or_deletes_it_and_opens_the_next_sprint(self):
        team = self.team(backlog([{'id': 'I3', 'title': 'Total wrong', 'type': 'bug', 'status': 'open', 'area': 'CART'}, {'id': 'I4', 'title': 'Dup', 'type': 'bug', 'status': 'duplicate'}], 5, {'id': 'S1'}, {'id': 'S2'}))
        s = ts.from_issue(team, 'I3')
        self.eq([s['key'], s['tickets'][0]['id'], s['tickets'][0]['sprint'], s['issues'][0]['ticket']], ['I3', 'I3-T1', 'S1', 'I3-T1'])
        self.eq(s['gates'], ['code-reviewer'], 'qa joins when the diff calls it')
        self.assertNotIn('I3', [i['id'] for i in load(ts.backlog_path(team))['issues']], 'moved out of the backlog')
        self.refuses(r'not in \.team/backlog\.json', ts.from_issue, team, 'I3')
        ts.write_story(team, story(tickets=[tk(status='done', closed='2026-12-07')]))
        self.eq(ts.close_sprint(team), {'sprint': 'S1', 'closed': 3, 'archived': True})
        lines = [json.loads(x) for x in read(join(team, 'archive', 'S1.jsonl')).strip().split('\n')]
        self.eq([x['id'] for x in lines], ['CART-T1', 'I1', 'I4'])
        self.eq([lines[0]['closed'], lines[0]['status']], ['2026-12-07', 'done'], 'a ticket line keeps its status (done or dropped)')
        self.ok(not exists(ts.story_path(team, 'CART')) and exists(ts.story_path(team, 'I3')), 'done story gone, open story kept')
        b = load(ts.backlog_path(team))
        self.eq([b['sprint']['current']['id'], b['sprint']['next'], b['issues']], ['S2', None, []])
        ts.write_story(team, story(tickets=[tk(status='done')]))
        self.assertIs(ts.close_sprint(team, remove=True)['archived'], False)
        self.ok(not self.exists(team, 'archive', 'S2.jsonl'), '--delete writes no archive')

    def test_from_issue_with_several_issues_one_story_one_ticket_closed_together_all_or_nothing(self):
        team = self.team(backlog([{'id': 'I3', 'title': 'A title that is exactly eight words long', 'type': 'bug', 'status': 'open', 'area': 'CART', 'files': ['src/a.js:3']},
                                  {'id': 'I5', 'title': 'Other', 'type': 'bug', 'status': 'open', 'files': ['src/a.js:9-12', 'src/b.js']}, {'id': 'I6', 'title': 'Dup', 'type': 'bug', 'status': 'duplicate'}], 9))
        self.refuses(r'I9 is not in', ts.from_issue, team, ['I3', 'I9'])
        self.refuses(r'I6 is duplicate', ts.from_issue, team, ['I3', 'I6'])
        self.ok(not exists(ts.story_path(team, 'I3')), 'nothing written')
        s = ts.from_issue(team, ['I3', 'I5'])
        self.eq([s['key'], len(s['tickets']), s['tickets'][0]['files'], [i['ticket'] for i in s['issues']]], ['I3', 1, ['src/a.js', 'src/b.js'], ['I3-T1', 'I3-T1']])
        self.eq(ts.validate_story(s, ts.story_path(team, 'I3')), [])
        ts.on_spawn(team, agent=DEV, ticket='I3-T1')
        self.eq([i['status'] for i in self.load(team, 'I3')['issues']], ['in-progress', 'in-progress'])

    def test_from_issue_in_parallel_sessions_on_one_shared_team_no_removal_is_lost(self):
        n = 8
        team = self.team(backlog([{'id': f'I{k + 1}', 'title': 'x', 'type': 'bug', 'status': 'open'} for k in range(n)], 99))
        running = [subprocess.Popen([sys.executable, TOOL, 'from-issue', f'I{k + 1}', team], stdout=subprocess.DEVNULL) for k in range(n)]
        self.eq([p.wait() for p in running], [0] * n)
        b = ts.read_board(team)
        self.eq([len(b['backlog']['issues']), len(b['stories'])], [0, n])
        self.eq([f for f in os.listdir(team) if re.search('lock|tmp', f)], [])
        os.mkdir(join(team, '.lock'))
        self.refuses(r'another session is writing', ts.with_lock, team, lambda: 1, wait=50)
        self.eq(ts.with_lock(team, lambda: 1, stale=-1), 1, 'a dead session does not hold the lock')

    @skipIf(os.name == 'nt', 'Windows ignores TZ names')
    def test_today_is_the_local_date(self):
        code = "import team_state as ts; print(ts.today(ts.ms_of('2026-12-23T18:30:00Z')))"
        days = [subprocess.run([sys.executable, '-c', code], cwd=dirname(TOOL), env={**os.environ, 'TZ': tz}, stdout=subprocess.PIPE, encoding='utf-8').stdout.strip() for tz in ('Asia/Ho_Chi_Minh', 'UTC')]
        self.eq(days, ['2026-12-24', '2026-12-23'])

    def test_migrate_a_043_workspace_becomes_stories_and_backlog_dry_run_first_old_files_to_archive_v1(self):
        team = join(self.tmp('tt-mig-'), '.team')
        put(join(team, 'items', 'cart-discount.json'), {
            'v': 1, 'slug': 'cart-discount', 'key': 'CART', 'title': 'Fix full discount total', 'pipeline': 'fix', 'tier': 'T1', 'step': 'review', 'status': 'running', 'next': 'Fix F1', 'round': 1,
            'verdicts': {'code-reviewer': 'FAIL r1'}, 'tickets': [{'id': 'CART-T1', 'status': 'doing'}],
            'findings': [{'id': 'F1', 'title': 'Off by one', 'by': 'code-reviewer', 'severity': 'major', 'blocking': True, 'status': 'verified', 'test': 'test/cart.test.js::full'}]})
        put(join(team, 'TASKS.md'), '\n'.join([
            '# Task board', '', '## Sprints', '', 'Current: **S1** · 2026-12-01 → 2026-12-14 · goal: Checkout · capacity 5d', '',
            '## [CART] cart-discount · CART — Fix full discount total', '',
            '| Ticket | Summary | Owner | Files | Depends on | Est (d) | Agent time | Sprint | ACs |', '|---|---|---|---|---|---|---|---|---|',
            '| CART-T1 | Round the discount to whole cents | developer | src/cart.js | – | 1 | – | S1 | CART-AC1 |',
            '| CART-T2 | Add the full discount test | developer | test/cart.test.js | CART-T1 | 0.5 | – | S1 | – |', '',
            '## Risks', '', '| Risk | Summary | Likelihood | Impact | Owner | Mitigation | Source | Status |', '|---|---|---|---|---|---|---|---|',
            '| R1 | Provider API may change | low | high | pm | pin version | – | open |', '']))
        put(join(team, 'ISSUES.md'), '\n'.join([
            '# Issues', '', 'Next ID: I8', '', '| ID | Title | Type | Severity | Priority | Area | Status | Source | Item |', '|---|---|---|---|---|---|---|---|---|',
            '| I5 | Full discount adds a cent | bug | major | P1 | CART | in-progress | user | cart-discount |',
            '| I6 | VAT off | feature/gap | minor | P2 | cart/vat | open | escaped cart-discount | – |',
            '| I7 | Old crash | bug | major | P2 | – | fixed abc1234 | qa | – |', '']))
        put(join(team, 'STATE.md'), 'x\n')
        os.makedirs(join(team, 'reports', 'cart-discount'))
        dry = ts.migrate_team(team)
        self.ok(self.exists(team, 'items') and not self.exists(team, 'stories'), 'dry run writes nothing')
        self.eq(dry['stories'], [{'key': 'CART', 'status': 'doing', 'tickets': 2, 'issues': 1}])
        self.eq(dry['backlog'], {'issues': 2, 'nextIssue': 9, 'sprint': 'S1'}, 'I6 and risk R1 as I8')
        self.eq(dry['notes'], [])
        ts.migrate_team(team, write=True)
        s = self.load(team)
        self.eq(ts.validate_story(s, ts.story_path(team, 'CART')), [])
        self.eq([[t['id'], t['status'], t['sprint']] for t in s['tickets']], [['CART-T1', 'doing', 'S1'], ['CART-T2', 'todo', 'S1']])
        self.eq(s['tickets'][1]['depends'], ['CART-T1'])
        self.eq([s['issues'][0][k] for k in ('id', 'status', 'ticket')], ['I5', 'in-progress', 'CART-T1'], 'in progress stays tied to the running ticket, so its close fixes it')
        self.assertNotIn('est', s['tickets'][0], 'no estimates')
        self.eq(s['findings'][0]['status'], 'fixed', 'verified (≤0.42.1) becomes fixed')
        self.eq(s['verdicts']['code-reviewer'], {'v': 'FAIL', 'round': 1})
        self.eq([[i['id'], i['type'], i.get('area'), i.get('escaped')] for i in load(ts.backlog_path(team))['issues']],
                [['I6', 'enhancement', 'CART-VAT', 'CART'], ['I8', 'risk', None, None]], 'old free-word type and lowercase area are mapped')
        for f in ('items', 'reports', 'STATE.md', 'TASKS.md', 'ISSUES.md'):
            self.ok(self.exists(team, 'archive', 'v1', f), f)
        self.match(read(join(team, 'archive', 'migrated.jsonl')), r'"id":"I7"')
        self.match(read(join(team, 'TASKS.md')), r'^# Task board\n\n> Generated', 'views rendered')


class Documents(Board):
    def test_each_template_passes_its_own_check(self):
        for name, kind in (('STORY', 'story'), ('ARCHITECTURE', 'architecture'), ('DESIGN', 'design')):
            self.eq(ts.doc_problems(kind, template(name)), [], name)

    def test_missing_unknown_empty_and_misplaced_sections_acs_sizes(self):
        doc = template('STORY')

        def sub(rx, new):
            return re.sub(rx, lambda m: new, doc, count=1)

        def has(text, rx, kind='story'):
            self.match(problems(kind, text), rx)
        self.eq(ts.doc_problems('story', sub(r'## Design[\s\S]*?(?=\n## Decisions)', '## Design\nnone\n\n## Screens\nnone\n')), [], 'a part not needed is one line')
        has(doc.replace('### Goals', '### Open questions', 1), r'Spec: no "Goals"\nSpec: "Open questions" is not in the template')
        has(f'{doc}\n## Round 3 changes\nx\n', r'"Round 3 changes" is not in the template')
        has(sub(r'## Spec[\s\S]*?(?=\n## Design)', '## Spec\nnone\n'), r'Spec: no "Purpose"')
        has(sub(r'### Risks\n.*', '### Risks\n'), r'"Risks" is empty: write none')
        has(sub(r'## Decisions[\s\S]*', '').replace('## Spec', '## Decisions\nnone\n\n## Spec', 1), r'order is Spec · Design · Screens · Decisions')
        has(sub(r'- AC1:.*', 'none'), r'no acceptance criterion')
        has(sub(r'- AC1:.*', '- AC1: a → b\n- AC1: c → d'), r'AC1 twice')
        has(sub(r'- AC1:.*', '\n'.join(f'- AC{n + 1}: a → b' for n in range(13))), r'13 acceptance criteria \(max 12\)')
        has(f"{doc}\n{'x' * 301}\n", r'301 characters')
        has(template('ARCHITECTURE') + '\n- a rule' * 121, r'lines \(max 120\)', 'architecture')
        self.eq(ts.doc_problems('story', doc.replace('<screen> → <action>', '## Round 3', 1)), [], 'a heading in a block is no section')

    def test_a_dead_path_is_told_a_route_a_package_a_placeholder_and_a_block_are_not(self):
        d = self.tmp('docs-')
        put(join(d, 'src', 'cart', 'view.ts'), '')
        rule = '- `src/cart/view.ts`, `src/cart/view.ts:12`, `src/cart/`, `/users/42.json`, `@acme/ui`, `text/html`, `src/<name>/view.ts`\n- `src/gone/view.ts` and `lib/`'
        self.eq(ts.doc_problems('architecture', template('ARCHITECTURE').replace('- <rule new code must follow>', rule, 1), d), ['no such file: src/gone/view.ts, lib/'])

    def test_a_done_storys_file_goes_to_archive_with_the_next_render_never_over_another_an_orphan_is_drift(self):
        team = self.team()
        for f in ('work/CART.md', 'work/GONE.md', 'archive/CART.md'):
            put(join(team, f), template('STORY'))

        def save(**over):
            put(ts.story_path(team, 'CART'), story(**over))
            ts.render_team(team)
        save()
        self.ok(self.exists(team, 'work/CART.md'), 'open story: the file stays')
        self.eq([[x['file'], x['kind']] for x in ts.docs_drift(team)], [['work/GONE.md', 'no-story']])
        self.match('\n'.join(f"{x['file']} {x['kind']}" for x in ts.drift_team(team, commits=[])), r'work/GONE\.md document')
        save(status='done', tickets=[tk(status='done')])
        self.ok(not self.exists(team, 'work/CART.md') and self.exists(team, 'archive/CART.md') and self.exists(team, 'archive/CART-2.md'))
        self.ok(self.exists(team, 'work/GONE.md'), "a file with no story is the user's call")

    def test_a_finished_story_takes_the_acs_it_replaces_out_of_the_old_specs_the_last_one_deletes_the_file_a_dropped_one_nothing(self):
        team = self.team()

        def old(name):
            f = join(team, 'archive', name)
            return read(f) if exists(f) else None

        def end(status):
            put(ts.story_path(team, 'CART'), story(status='done', tickets=[tk(status=status)]))
            return ts.render_team(team)
        new = spec('- AC1: x → y', '- LOGIN AC1, AC3: now three tries\n- TAX AC1: gone\n- BILL all: new billing')
        put(join(team, 'archive', 'LOGIN.md'), spec('- AC1: a → b\n- AC3: c → d,\n  and e\n- AC10: f → g'))
        put(join(team, 'archive', 'TAX.md'), spec('- AC1: a → b'))
        put(join(team, 'archive', 'BILL.md'), spec('- AC1: a → b\n- AC2: a → c'))
        put(join(team, 'work', 'CART.md'), new)
        self.eq(ts.doc_problems('story', new, dirname(team)), [])
        end('dropped')
        self.ok(old('dropped/CART.md') and not old('CART.md') and old('TAX.md') and 'AC3' in old('LOGIN.md'), 'nothing built: the old specs stay')
        put(join(team, 'work', 'CART.md'), new)
        self.eq(end('done'), ['archive/LOGIN.md: AC1, AC3 removed (replaced)', 'archive/TAX.md deleted (replaced)', 'archive/BILL.md deleted (replaced)'])
        self.eq(old('LOGIN.md'), spec('- AC10: f → g'), 'the wrapped line goes too, AC10 is not AC1')
        self.ok(old('CART.md') and not old('TAX.md') and not old('BILL.md'))
        self.eq(end('done'), [], 'once')

    def test_a_partly_dropped_story_keeps_its_spec_in_work_and_deletes_nothing_until_it_is_settled(self):
        team = self.team()
        put(join(team, 'archive/LOGIN.md'), spec('- AC1: a → b'))
        put(join(team, 'work/CART.md'), spec('- AC1: x → y', '- LOGIN all: new login'))
        ts.write_story(team, story(status='done', tickets=[tk(status='done'), tk(id='CART-T2', status='dropped')]))
        self.eq(ts.render_team(team), [])
        self.ok(self.exists(team, 'work/CART.md') and self.exists(team, 'archive/LOGIN.md'))
        self.eq([x['kind'] for x in ts.docs_drift(team)], ['partly-dropped'])
        self.refuses(r'no \.team/work/NOPE', ts.settle_spec, team, 'NOPE')
        self.eq(ts.settle_spec(team, 'CART'), ['archive/LOGIN.md deleted (replaced)', 'work/CART.md → archive/CART.md'])
        ts.write_story(team, story())
        put(join(team, 'work/CART.md'), spec('- AC1: x → y'))
        self.refuses(r'not a done story', ts.settle_spec, team, 'CART')

    def test_a_replaces_line_that_is_not_exact_is_told_and_deletes_nothing(self):
        team = self.team()
        put(join(team, 'archive', 'LOGIN.md'), spec('- AC1: a → b'))
        doc = spec('- AC1: x → y', '- LOGIN\n- LOGIN (AC1)\n- LOGIN AC4: x\n- NOPE all: x')
        self.eq(ts.replaces_of(doc)['bad'], ['LOGIN', 'LOGIN (AC1)'])
        self.eq([re.sub(r' is not .*', '', x) for x in ts.doc_problems('story', doc, dirname(team))], ['Replaces: "LOGIN"', 'Replaces: "LOGIN (AC1)"', 'Replaces: LOGIN has no AC4', 'Replaces: no .team/archive/NOPE.md'])


if __name__ == '__main__':
    main()
