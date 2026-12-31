"""skills/control-center/scripts: commands with real effects on a real board and real git, the log, and the hub's server and wait."""
import http.client
import json
import os
import re
import shutil
import stat
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from os.path import dirname, exists, join
from unittest import skipIf
from urllib.parse import urljoin, urlsplit

from support import REPO, ROOT, SKILLS, Case, git, load, main, node_check, put, read, repo

import control as ct
import team_state as ts
import triage_board as tb

CLI = join(SKILLS, 'control-center', 'scripts', 'control.py')
ENV = {**os.environ, 'CLAUDE_CODE_REMOTE': '', 'CLAUDE_CODE_SESSION_ID': 's1'}


def issue(n, **o):
    return {'id': f'I{n}', 'title': f'Issue {n}', 'type': 'bug', 'status': 'open', 'priority': 'P2', 'severity': 'major', 'area': f'A{n}', 'files': [f'src/{n}.js'], **o}


def cli(d, *args, env=ENV):
    return subprocess.run([sys.executable, CLI, *args], cwd=d, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, encoding='utf-8').stdout


def until(fn):
    for _ in range(200):
        x = fn()
        if x:
            return x
        time.sleep(0.05)
    raise AssertionError('timed out')


def save(f, b):
    return put(f, json.dumps(b, ensure_ascii=False, indent=2) + '\n')


class Control(Case):
    def project(self, issues=(), ignored=False):
        """A project with one batch per issue, unless they share a file → (folder, .team)."""
        d = self.tmp('control-')
        team = join(d, '.team')
        put(join(d, 'src/1.js'), 'one\n')
        if ignored:
            put(join(d, '.gitignore'), '.team/\n')
        put(join(team, 'backlog.json'), {'v': 2, 'nextIssue': len(issues) + 1, 'sprint': {'current': None, 'next': None}, 'issues': list(issues)})
        repo(d)
        # control.py commits a merge itself, so the project has a user of its own.
        git(d, 'config', 'user.email', 't@example.invalid')
        git(d, 'config', 'user.name', 't')
        if issues:
            tb.execute(team, ['plan', '--max', '1'])
        return d, team

    def page(self, team, action, args=None, **more):
        return ct.dispatch(team, {'action': action, 'args': args or {}, **more}, 'page')

    def sure(self, team, action, args):
        r = self.page(team, action, args)
        self.eq(r['state'], 'confirm', r.get('note'))
        return self.page(team, action, args, confirm=r['token'])

    def ends(self, want, team, action, args=None, msg=None):
        r = self.page(team, action, args)
        self.eq(r['state'], want, msg or r.get('note'))
        return r

    def checks(self, team, command):
        put(join(team, 'control', 'config.json'), {'checks': command})

    def batch(self, team, bid):
        return next((b for b in tb.load_triage(team)['batches'] if b['id'] == bid), None)

    def state(self, team, cid):
        return ct.commands(ct.events(team))[cid]['state']

    def open(self, team, bid):
        """What the Main Session does with a handed batch: a worktree and a session, then the board."""
        br = f'batch-{bid.lower()}'
        git(dirname(team), 'worktree', 'add', '-q', '-b', br, join(self.tmp('control-w-'), 'w'))
        tb.execute(team, ['running', bid, '--session', 'local_x', '--branch', br])

    def begin(self, team, bid):
        self.ends('handed', team, 'start', {'batch': bid})
        self.open(team, bid)

    def work(self, team, bid, n):
        """What the batch's session does: fix, close the issue in its story, commit → its .team/."""
        own = tb.worktree_team(team, self.batch(team, bid)['run']['branch'])
        put(join(dirname(own), f'src/{n}.js'), 'fixed\n')
        self.story(own, f'I{n}', title=f'Issue {n}', status='done', round=0, gates=['code-reviewer'], tickets=[{'id': f'I{n}-T1', 'title': f'Issue {n}', 'owner': 'developer', 'status': 'done'}],
                   issues=[issue(n, status='fixed', ticket=f'I{n}-T1', closed='2026-12-24')])
        git(dirname(own), 'add', 'src', f'.team/stories/I{n}.json')
        git(dirname(own), 'commit', '-qm', f'fix I{n}')
        return own

    def fixed(self, team, bid, n):
        """A batch of one issue, begun, worked on and reported."""
        self.begin(team, bid)
        own = self.work(team, bid, n)
        ct.report(team, bid, f'BATCH {bid} DONE b c\nI{n} fixed — ok')
        return own

    def story(self, team, key, **o):
        return put(join(team, 'stories', f'{key}.json'), {'v': 2, 'key': key, 'title': key, 'status': 'todo', 'next': 'build', 'tickets': [{'id': f'{key}-T1', 'title': 'Add', 'owner': 'developer', 'status': 'todo'}], **o})


class Handing(Control):
    def test_start_hands_over_one_written_brief_it_is_done_only_when_the_board_shows_the_session(self):
        _, team = self.project([issue(1)])
        r = self.page(team, 'start', {'batch': 'B1'}, id='same-id-1')
        self.eq(r['state'], 'handed')
        self.match(r['brief']['prompt'], r'^/technical-team:run batch B1')
        ct.snapshot(team)
        self.eq(self.state(team, 'same-id-1'), 'handed')
        self.assertIsNone(self.batch(team, 'B1').get('run'), 'not shown as running')
        self.ok(not any('brief' in e for e in ct.events(team)), 'the brief stays out of the log')
        self.eq(self.page(team, 'start', {'batch': 'B1'}, id='same-id-1')['state'], 'handed', 'sent twice')
        self.ends('failed', team, 'start', {'batch': 'B1'}, 'handed over once')
        self.open(team, 'B1')
        ct.snapshot(team)
        self.eq(self.state(team, 'same-id-1'), 'done')

    def test_a_handed_batch_can_be_dropped_and_started_again(self):
        _, team = self.project([issue(1)])
        r = self.page(team, 'start', {'batch': 'B1'})
        self.ends('cancelled', team, 'reject', {'cmd': r['id']})
        self.ends('handed', team, 'start', {'batch': 'B1'})

    def test_work_hands_over_an_open_story_of_this_checkout_once_and_is_done_when_the_story_moves(self):
        _, team = self.project([issue(1)])
        f = self.story(team, 'CART')
        r = self.ends('handed', team, 'work', {'story': 'CART'})
        self.match(r['brief']['resume'], r'^/technical-team:run CART.*build')
        self.ends('failed', team, 'work', {'story': 'CART'}, 'handed over once')
        ct.snapshot(team)
        self.eq(self.state(team, r['id']), 'handed')
        os.utime(f, (time.time() + 5, time.time() + 5))
        ct.snapshot(team)
        self.eq(self.state(team, r['id']), 'done')
        self.ends('failed', team, 'work', {'story': 'NOPE'}, 'no such story')

    def test_one_ticket_of_a_story_is_handed_over_on_its_own(self):
        _, team = self.project()
        self.story(team, 'CART')
        self.ends('failed', team, 'work', {'story': 'CART', 'ticket': 'CART-T9'}, 'no such ticket')
        self.match(self.page(team, 'work', {'story': 'CART', 'ticket': 'CART-T1'})['brief']['resume'], r'only ticket CART-T1')

    def test_one_issue_is_fixed_on_its_own_a_batch_of_one_started_like_any_batch(self):
        _, team = self.project([issue(1, files=['src/1.js']), issue(2, files=['src/1.js']), issue(3)])
        tb.execute(team, ['plan'])
        self.eq(len(self.batch(team, 'B1')['issues']), 3)
        r = self.ends('handed', team, 'fix', {'issue': 'I3'})
        bid = r['args']['batch']
        self.eq(self.batch(team, bid)['issues'], ['I3'])
        self.match(r['brief']['prompt'], f'run batch {bid}')
        self.ends('failed', team, 'fix', {'issue': 'I3'}, 'handed over once')
        self.open(team, bid)
        ct.snapshot(team)
        self.eq(self.state(team, r['id']), 'done')
        self.ends('failed', team, 'fix', {'issue': 'I9'}, 'no such issue')

    def test_triage_is_handed_over_once_and_done_when_the_board_was_planned_again(self):
        _, team = self.project([issue(1)])
        r = self.ends('handed', team, 'triage')
        self.match(r['brief']['triage'], r'^/technical-team:triage .*however few')
        self.ends('failed', team, 'triage', msg='handed over once')
        ct.snapshot(team)
        self.eq(self.state(team, r['id']), 'handed')
        time.sleep(0.005)
        tb.execute(team, ['plan'])
        ct.snapshot(team)
        self.eq(self.state(team, r['id']), 'done')

    def test_one_command_id_sent_twice_at_the_same_time_runs_once_also_when_it_is_approved_twice(self):
        for n in range(5):
            _, team = self.project([issue(1)])
            with ThreadPoolExecutor(8) as pool:
                def at_once(action, args=None, **more):
                    return [f.result() for f in [pool.submit(self.page, team, action, args, **more) for _ in range(8)]]
                cid = f'same-id-{n}x'
                self.eq(len([x for x in at_once('triage', id=cid) if x.get('brief')]), 1)
                self.eq(len([e for e in ct.events(team) if e.get('id') == cid and e.get('state') == 'handed']), 1)
                w = ct.dispatch(team, {'action': 'start', 'args': {'batch': 'B1'}}, 'main')
                self.eq(len([x for x in at_once('approve', {'cmd': w['id']}) if x.get('brief')]), 1)
            self.eq(self.state(team, w['id']), 'handed')

    def test_an_agent_cannot_start_merge_or_approve_it_waits_for_the_user(self):
        _, team = self.project([issue(1)])
        r = ct.dispatch(team, {'action': 'start', 'args': {'batch': 'B1'}}, 'main')
        self.eq(r['state'], 'awaiting')
        self.eq(ct.dispatch(team, {'action': 'approve', 'args': {'cmd': r['id']}}, 'main')['state'], 'rejected')
        self.ends('handed', team, 'approve', {'cmd': r['id']})
        self.ends('failed', team, 'approve', {'cmd': r['id']}, 'only once')

    def test_a_command_whose_process_died_is_unknown_never_done(self):
        _, team = self.project([issue(1)])
        ct.log(team, {'kind': 'cmd', 'id': 'dead-one', 'action': 'merge', 'args': {'batch': 'B1'}, 'state': 'running', 'pid': 2 ** 22 + 7})
        ct.snapshot(team)
        self.eq(self.state(team, 'dead-one'), 'unknown')

    def test_a_denied_unknown_or_malformed_command_does_nothing_and_is_in_the_log(self):
        _, team = self.project([issue(1)])
        put(join(team, 'control', 'config.json'), {'deny': ['start']})
        for a, x in (('start', {'batch': 'B1'}), ('constructor', {}), ('__class__', {}), ('fix', {}), ('status', {'issue': 'I1'}), ('add', {'title': 'x'}), ('doc', {'path': 'README.md', 'text': 'x'})):
            self.ends('rejected', team, a, x)
        self.eq(len([e for e in ct.events(team) if e.get('state') == 'rejected']), 7)

    def test_a_queued_batch_whose_needs_were_confirmed_starts_when_it_is_unblocked_a_need_nobody_confirmed_waits_for_a_click(self):
        for known in (True, False):
            _, team = self.project([issue(1), issue(2, depends=['I1'], needs='staging')])
            self.eq(self.sure(team, 'start', {'batch': 'B2'})['state'], 'done', 'queued')
            if not known:
                tb.edit_issue(team, 'I2', lambda i: i.update(needs='a phone'))
            self.ends('done', team, 'status', {'issue': 'I1', 'to': 'wontfix'})
            self.eq([r['state'] for r in ct.freed(team)], ['handed'] if known else [])


class Merging(Control):
    def test_a_report_puts_results_and_findings_on_the_board_a_merge_hands_over_the_batch_that_waited_for_it(self):
        d, team = self.project([issue(1), issue(2, depends=['I1'])])
        self.begin(team, 'B1')
        self.ends('done', team, 'start', {'batch': 'B2'}, 'queued on the board')
        self.assertIs(next(b for b in ct.snapshot(team)['batches'] if b['id'] == 'B2')['queued'], True)
        with self.assertRaisesRegex(Exception, 'not over'):
            ct.report(team, 'B1', 'still working on B1')
        self.work(team, 'B1', 1)
        last = 'Done.\nBATCH B1 DONE batch-b1 abc\nI1 fixed — npm test passes\nNEW bug src/x.js:3 — empty list crashes'
        ct.report(team, 'B1', last)
        ct.report(team, 'B1', last)
        s = ct.snapshot(team)
        self.eq(next(i for i in s['issues'] if i['id'] == 'I1')['note'], 'npm test passes')
        self.eq([f['text'] for f in s['found']], ['empty list crashes'])
        self.page(team, 'seen', {'key': s['found'][0]['key']})
        self.eq(ct.snapshot(team)['found'], [])
        self.checks(team, 'grep -q fixed src/1.js')
        self.eq(ct.freed(team), [], 'still blocked')
        self.eq(self.sure(team, 'merge', {'batch': 'B1'})['state'], 'done')
        self.eq(read(join(d, 'src/1.js')), 'fixed\n')
        [after] = ct.freed(team)
        self.eq(after['state'], 'handed')
        self.match(after['brief']['prompt'], r'run batch B2')
        self.eq(ct.freed(team), [], 'handed over once')

    def test_red_checks_and_conflicts_leave_the_base_branch_as_it_was(self):
        d, team = self.project([issue(1)])
        self.fixed(team, 'B1', 1)
        head = git(d, 'rev-parse', 'HEAD')
        self.checks(team, 'echo broken; exit 1')
        m = self.sure(team, 'merge', {'batch': 'B1'})
        self.eq(m['state'], 'failed')
        self.match(m['note'], r'broken')
        self.eq([git(d, 'rev-parse', 'HEAD'), git(d, 'status', '--porcelain', '--untracked-files=no')], [head, ''])
        put(join(d, 'src/1.js'), 'other\n')
        git(d, 'commit', '-qam', 'other')
        m = self.sure(team, 'merge', {'batch': 'B1'})
        self.eq(m['state'], 'failed')
        self.match(m['note'], r'src/1\.js')
        self.eq(read(join(d, 'src/1.js')), 'other\n')
        self.eq(self.batch(team, 'B1')['run']['state'], 'review')

    def test_branches_that_take_neighbouring_issues_off_a_tracked_backlog_merge_by_id_changes_not_committed_here_survive(self):
        d, team = self.project([issue(1), issue(2), issue(3)])
        save(join(team, 'backlog.json'), ts.read_board(team)['backlog'])
        git(d, 'add', '.team/backlog.json')
        git(d, 'commit', '-qm', 'board')
        for n in (1, 2):
            self.begin(team, f'B{n}')
            own = self.work(team, f'B{n}', n)
            b = load(join(own, 'backlog.json'))
            save(join(own, 'backlog.json'), {**b, 'issues': [i for i in b['issues'] if i['id'] != f'I{n}']})
            git(dirname(own), 'commit', '-qam', 'backlog')
            ct.report(team, f'B{n}', f'BATCH B{n} DONE b c\nI{n} fixed — ok')
        tb.execute(team, ['priority', 'I3', 'P1'])
        for n in (1, 2):
            m = self.sure(team, 'merge', {'batch': f'B{n}'})
            self.eq(m['state'], 'done', m.get('note'))
        self.eq([[i['id'], i['priority']] for i in ts.read_board(team)['backlog']['issues']], [['I3', 'P1']])
        self.eq([i['id'] for i in json.loads(git(d, 'show', 'HEAD:.team/backlog.json'))['issues']], ['I3'])
        self.ok(not any(e.get('type') == 'error' for e in ct.events(team)))

    def test_an_edit_here_that_clashes_with_the_branch_stops_the_merge_before_the_commit_and_stays(self):
        d, team = self.project([issue(1), issue(2)])
        f = save(join(team, 'backlog.json'), ts.read_board(team)['backlog'])
        git(d, 'commit', '-qam', 'board')
        self.begin(team, 'B1')
        own = self.work(team, 'B1', 1)
        b = load(join(own, 'backlog.json'))
        next(i for i in b['issues'] if i['id'] == 'I2')['priority'] = 'P3'
        save(join(own, 'backlog.json'), b)
        git(dirname(own), 'commit', '-qam', 'backlog')
        ct.report(team, 'B1', 'BATCH B1 DONE b c\nI1 fixed — ok')
        tb.execute(team, ['priority', 'I2', 'P1'])
        head, before = git(d, 'rev-parse', 'HEAD'), read(f)
        m = self.sure(team, 'merge', {'batch': 'B1'})
        self.eq(m['state'], 'failed')
        self.match(m['note'], r'I2\.priority')
        self.eq([git(d, 'rev-parse', 'HEAD'), read(f)], [head, before])
        self.eq(self.batch(team, 'B1')['run']['state'], 'review')

    def test_while_a_merge_runs_its_checks_the_board_stays_as_it_is_so_a_red_check_is_still_undone(self):
        d, team = self.project([issue(1), issue(2)])
        self.fixed(team, 'B1', 1)
        self.checks(team, 'touch .git/checking; n=0; while [ ! -e .git/go ] && [ $n -lt 500 ]; do sleep 0.02; n=$((n+1)); done; exit 1')
        with ThreadPoolExecutor(1) as pool:
            merge = pool.submit(self.sure, team, 'merge', {'batch': 'B1'})
            until(lambda: merge.done() or exists(join(d, '.git/checking')))
            other = self.ends('failed', team, 'status', {'issue': 'I2', 'to': 'wontfix'}, 'a merge runs')
            self.assertNotIn(other['id'], ct.commands(ct.events(team)), 'nothing ran, nothing is logged')
            put(join(d, '.git/go'), '')
            m = merge.result()
        self.eq(m['state'], 'failed')
        self.match(m['note'], r'Undone')
        self.ok(not exists(join(d, '.git/MERGE_HEAD')))
        self.eq(git(d, 'status', '--porcelain', '--untracked-files=no'), '')
        self.ends('done', team, 'status', {'issue': 'I2', 'to': 'wontfix'}, 'free again')

    def test_finished_batches_leave_the_page_with_their_issues_a_check_is_over_by_its_result_ids_are_not_reused(self):
        _, team = self.project([issue(1), issue(2), issue(3, type='check')])
        self.ends('failed', team, 'archive', msg='nothing is over')
        self.fixed(team, 'B1', 1)
        self.ends('failed', team, 'archive', {'batch': 'B1'}, 'not merged yet')
        self.eq(self.sure(team, 'merge', {'batch': 'B1'})['state'], 'done')
        r = self.ends('done', team, 'archive')
        self.eq(r['brief']['archive'], [{'batch': 'B1', 'session': 'local_x'}])
        s = ct.snapshot(team)
        self.eq([b['id'] for b in s['batches']], ['B2', 'B3'])
        self.assertNotIn('I1', [i['id'] for i in s['issues']])
        self.begin(team, 'B3')
        ct.report(team, 'B3', 'BATCH B3 DONE b c\nI3 checked — fine')
        self.eq(next(i for i in ts.read_board(team)['backlog']['issues'] if i['id'] == 'I3')['status'], 'verified')
        self.ends('done', team, 'archive', {'batch': 'B3'})
        tb.execute(team, ['plan'])
        self.eq([[b['id'], *b['issues']] for b in ct.snapshot(team)['batches']], [['B4', 'I2']])


class Page(Control):
    def test_the_user_moves_a_status_an_issue_closes_and_opens_a_ticket_takes_its_issues_along(self):
        _, team = self.project([issue(1)])

        def one():
            return ts.read_board(team)['backlog']['issues'][0]

        def cart():
            s = ts.read_board(team)['stories'][0]['data']
            return [s['status'], s['issues'][0]['status']]
        self.ends('done', team, 'status', {'issue': 'I1', 'to': 'wontfix'})
        self.eq(one()['status'], 'wontfix')
        self.ends('done', team, 'status', {'issue': 'I1', 'to': 'open'})
        self.eq([one()['status'], 'closed' in one()], ['open', False])
        self.ends('failed', team, 'status', {'issue': 'I1', 'to': 'fixed'}, 'fixed is earned')
        self.story(team, 'CART', gates=['code-reviewer'], tickets=[{'id': 'CART-T1', 'title': 'Add', 'owner': 'developer', 'status': 'todo', 'files': ['src/cart.js'], 'acs': ['AC1']}], issues=[issue(7, ticket='CART-T1')])
        seen = ct.snapshot(team)['stories'][0]['tickets'][0]
        self.eq([seen['files'], seen['acs'], seen['issues']], [['src/cart.js'], ['AC1'], ['I7']], 'the page can show a ticket in detail')
        self.ends('done', team, 'status', {'ticket': 'CART-T1', 'to': 'doing'})
        self.eq(cart(), ['doing', 'in-progress'])
        self.match(self.sure(team, 'status', {'ticket': 'CART-T1', 'to': 'done'})['risk'], r'code-reviewer')
        self.eq(cart(), ['done', 'fixed'])
        self.page(team, 'status', {'ticket': 'CART-T1', 'to': 'todo'})
        self.eq(cart(), ['todo', 'open'])
        s = ts.read_board(team)['stories'][0]['data']
        self.ok('closed' not in s and 'closed' not in s['issues'][0])
        self.ends('failed', team, 'status', {'ticket': 'CART-T1', 'to': 'nope'}, 'no such status')

    def test_a_story_worked_on_in_a_worktree_is_on_the_page_with_its_branch_copies_of_the_main_board_are_not(self):
        d, team = self.project()
        self.story(team, 'OLD')
        self.story(team, 'BOTH')
        git(d, 'add', '-A')
        git(d, 'commit', '-qm', 'stories')
        w = join(self.tmp('control-w-'), 'w')
        git(d, 'worktree', 'add', '-q', '-b', 'feat', w)
        self.story(join(w, '.team'), 'NEW')
        self.story(join(w, '.team'), 'BOTH', next='gates')
        self.story(team, 'OLD', next='moved here')

        def see():
            return {s['key']: [s.get('next'), s['branch']] for s in ct.snapshot(team)['stories']}
        self.eq(see(), {'OLD': ['moved here', None], 'BOTH': ['gates', 'feat'], 'NEW': ['build', 'feat']})
        self.match(self.page(team, 'work', {'story': 'NEW'})['note'], r'feat')
        self.match(self.page(team, 'status', {'ticket': 'NEW-T1', 'to': 'doing'})['note'], r'feat')
        git(w, 'add', '-A')
        git(w, 'commit', '-qm', 'feat')
        self.eq(see()['NEW'], ['build', 'feat'], 'committed on its branch')
        git(d, 'checkout', '-q', '--', '.team')
        git(d, 'merge', '-q', '--no-edit', 'feat')
        self.eq(see(), {'OLD': ['build', None], 'BOTH': ['gates', None], 'NEW': ['build', None]}, 'merged: the main checkout holds it')

    @skipIf(os.name == 'nt', 'symlinks')
    def test_a_worktree_whose_team_is_a_link_or_git_ignored(self):
        d, team = self.project(ignored=True)
        self.story(team, 'MAIN')
        trees = {}
        for n in ('link', 'copy'):
            trees[n] = join(self.tmp('control-w-'), 'w')
            git(d, 'worktree', 'add', '-q', '-b', n, trees[n])
        shutil.rmtree(join(trees['link'], '.team'), True)
        os.symlink(team, join(trees['link'], '.team'))
        self.story(join(trees['copy'], '.team'), 'OWN')
        self.eq([[s['key'], s['branch']] for s in ct.snapshot(team)['stories']], [['MAIN', None], ['OWN', 'copy']])

    def test_the_page_valid_script_nothing_loaded_from_elsewhere_only_commands_and_icons_that_exist(self):
        html = read(join(ROOT, 'skills/control-center/assets/control.html'))
        js, css = re.search(r'<script>([\s\S]*)</script>', html)[1], re.search(r'<style>([\s\S]*?)</style>', html)[1]
        self.assertIn(node_check(js), ('', None), 'the script parses')
        self.no_match(html, r'(?i)<(?:script|img|iframe|link)\b[^>]*(?:src|href)=')
        self.no_match(css, r'@import|url\(')
        self.no_match(html, r'(?i)\son(?:click|load|error|input|change)=', 'handlers are added in the script')
        used = set(re.findall(r"\bcb\([^\n]*?,'[a-z]+','([a-z]+)',\{", js))
        self.eq(used - {'reject'} - set(ct.ACTIONS), set(), 'commands')
        icons = set(re.findall(r"^([a-z]+):'", re.search(r'const IC=\{([\s\S]*?)\};', js)[1], re.M))
        self.eq(set(re.findall(r"\bic\('([a-z]+)'\)", js)) - icons, set(), 'icons')
        self.ok(used and icons)
        self.match(js, r'if\(D\.design\)L\.push', "the designer's options wait for a pick")


class Log(Control):
    def test_the_first_log_and_config_of_a_project_with_a_tracked_team_are_ignored_by_git(self):
        for first in (lambda t: ct.log(t, {'kind': 'event'}), lambda t: cli(REPO, 'checks', 'true', '--team', t)):
            d, team = self.project()
            first(team)
            self.ok(exists(join(team, 'control')))
            self.eq(git(d, 'status', '--porcelain', '--untracked-files=all', '--', '.team/control'), '')

    def test_trim_a_long_log_keeps_its_last_lines_and_all_that_is_still_open_a_short_one_is_left_alone(self):
        _, team = self.project([issue(1)])

        def cmd(cid, state):
            ct.log(team, {'kind': 'cmd', 'id': cid, 'action': 'triage', 'args': {}, 'state': state})
        for c in (('open-1', 'running'), ('open-1', 'handed'), ('late-1', 'running'), ('over-1', 'running'), ('over-1', 'done')):
            cmd(*c)
        for key in ('new', 'old'):
            ct.log(team, {'kind': 'event', 'type': 'found', 'key': key})
        ct.log(team, {'kind': 'event', 'type': 'seen', 'key': 'old'})
        for n in range(11):
            ct.log(team, {'kind': 'event', 'type': 'result', 'n': n})
        ct.log(team, {'kind': 'cmd', 'id': 'late-1', 'state': 'cancelled'})
        self.eq(ct.trim(team, 10), 0, 'exactly twice: left alone')
        ct.log(team, {'kind': 'event', 'type': 'result', 'n': 11})
        self.eq(ct.trim(team, 10), 7)
        evs = ct.events(team)
        cmds = ct.commands(evs)
        self.eq(list(cmds), ['open-1', 'late-1'])
        self.eq(cmds['late-1']['action'], 'triage', 'a command is kept whole')
        self.eq([e['key'] for e in evs if e.get('type') in ('found', 'seen')], ['new'])
        self.eq(evs[-1]['n'], 11)

    def test_lines_logged_by_another_process_while_the_log_is_trimmed_are_kept(self):
        _, team = self.project([issue(1)])
        for n in range(300):
            ct.log(team, {'kind': 'event', 'type': 'result', 'n': n})
        code = "import sys, control as ct\nfor n in range(200): ct.log(sys.argv[1], {'kind': 'event', 'type': 'found', 'key': f'k{n}'})"
        p = subprocess.Popen([sys.executable, '-c', code, team], cwd=dirname(CLI))
        while p.poll() is None:
            ct.trim(team, 5)
            time.sleep(0.001)
        self.eq(p.returncode, 0)
        self.eq(len([e for e in ct.events(team) if e.get('type') == 'found']), 200)


class Hub(Control):
    """Its server and a chat's wait, in processes of their own as in use."""

    def hub(self, d):
        self.url = re.search(r'^hub: (\S+)', cli(d, 'open'), re.M)[1]
        at = urlsplit(self.url)
        self.origin, self.key = f'{at.scheme}://{at.netloc}', at.path
        self.addCleanup(self.send, 'stop', {})

    def ask(self, url, method='GET', body=None, **headers):
        """→ (status, headers, body text)."""
        at = urlsplit(url)
        c = http.client.HTTPConnection(at.hostname, at.port, timeout=30)
        try:
            c.request(method, at.path + (f'?{at.query}' if at.query else ''), body, {k.replace('_', '-'): v for k, v in headers.items()})
            r = c.getresponse()
            return r.status, r.headers, r.read().decode()
        finally:
            c.close()

    def send(self, what, body, **headers):
        return self.ask(self.url + what, 'POST', json.dumps(body), **{'origin': self.origin, 'content_type': 'application/json', **headers})

    def click(self, cid, action, args=None, **more):
        return json.loads(self.send('do', {'id': cid, 'action': action, 'args': args or {}, **more})[2])

    def data(self):
        return json.loads(self.ask(f'{self.url}data')[2])

    def test_a_click_on_the_board_is_done_at_once_one_for_claude_ends_the_wait_of_the_chat_and_is_handed_over_once(self):
        d, team = self.project([issue(1, needs='App on :3000', desc='</script><b>x'), issue(2)])
        self.hub(d)
        self.assertIn(f'hub: {self.url}', cli(d, 'open'), 'one server per project')
        self.eq(self.data()['main'], 'none')
        for _ in range(2):
            self.eq(self.click('page-0001', 'status', {'issue': 'I2', 'to': 'wontfix'})['state'], 'done')
        self.eq(len([e for e in ct.events(team) if e.get('id') == 'page-0001' and e.get('state') == 'done']), 1, 'sent twice, run once')
        with ThreadPoolExecutor(2) as pool:
            waits = pool.submit(cli, d, 'wait')
            until(lambda: self.data()['main'] == 'waiting')
            asked = self.click('page-0002', 'start', {'batch': 'B1'})
            self.eq(asked['state'], 'confirm')
            self.match(asked['risk'], r'App on :3000')
            said = self.click('page-0002', 'start', {'batch': 'B1'}, confirm=asked['token'])
            self.eq(said['state'], 'handed')
            self.assertNotIn('brief', said, 'the brief is for the chat')
            self.match(waits.result(), r'"batch": "B1"[\s\S]*technical-team:run batch B1')
            self.eq(self.data()['main'], 'busy')
            # Clicks made while the chat works wait for it; a dropped one is gone.
            self.click('page-0003', 'triage')
            self.click('page-0004', 'reject', {'cmd': 'page-0003'})
            self.click('page-0005', 'triage')
            later = cli(d, 'wait')
            self.match(later, r'page-0005')
            self.no_match(later, r'page-0003|page-0002')
            first = pool.submit(cli, d, 'wait')
            until(lambda: self.data()['main'] == 'waiting')
            second = pool.submit(cli, d, 'wait', '--minutes', '0.02')
            self.match(first.result(), r'took over')
            self.match(second.result(), r'let go')
        self.eq(self.data()['main'], 'none')

    def test_the_hub_answers_only_its_own_page_key_host_origin_and_documents_are_checked(self):
        d, team = self.project([issue(1)])
        self.hub(d)
        for h in ({'origin': 'http://evil.test'}, {'origin': 'null'}, {'content_type': 'text/plain'}):
            self.eq(self.send('do', {'action': 'status', 'args': {'issue': 'I1', 'to': 'wontfix'}}, **h)[0], 404, h)
        for url in (f'{self.origin}/data', f'{self.origin}/wrong/data'):
            self.eq(self.ask(url)[0], 404, url)
        self.eq(self.ask(f'{self.url}data', host=f'evil.test:{urlsplit(self.url).port}')[0], 404, 'rebound')
        self.eq(self.ask(f'{self.url}doc?path=../../etc/passwd')[0], 400)
        self.eq(self.data()['issues'][0]['status'], 'open')
        self.eq(self.ask(f'{self.url}data', if_none_match=self.ask(f'{self.url}data')[1]['etag'])[0], 304)
        if os.name != 'nt':
            self.eq(stat.S_IMODE(os.stat(join(team, 'control/server.json')).st_mode) & 0o077, 0)
        self.eq(git(d, 'status', '--porcelain', '--untracked-files=all', '--', '.team/control'), '')

    def test_the_hub_links_the_designers_page_of_styles_while_it_exists_at_an_address_without_the_hubs_key(self):
        d, team = self.project()
        self.hub(d)
        self.assertIsNone(self.data()['design'])
        f = put(join(team, 'work/design-options.html'), '<title>five</title>')
        at = until(lambda: self.data()['design'])
        url = urljoin(self.url, at)
        self.no_match(at, re.escape(self.key))
        self.assertIn(f'design: {url}', cli(d, 'open'))
        _, headers, text = self.ask(url)
        self.match(text, r'five')
        self.match(headers['content-security-policy'], r"default-src 'none'")
        self.no_match(headers['content-security-policy'], r'connect-src')
        self.eq(self.ask(urljoin(url, 'data'))[0], 404, 'nothing else is there')
        os.unlink(f)
        self.eq(self.ask(url)[0], 404)

    def test_a_cloud_session_has_no_hub(self):
        d, _ = self.project()
        self.match(cli(d, 'open', env={**ENV, 'CLAUDE_CODE_REMOTE': 'true'}), r'hub: not here')


if __name__ == '__main__':
    main()
