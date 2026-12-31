"""skills/triage-board/scripts/triage_board.py: grouping, batch states, results read from the branch, merge, page."""
import json
import os
import re
import shutil
from os.path import join

from support import ROOT, Case, git, main, node_check, put, read, repo

import team_state as ts
import triage_board as tb


def issue(n, **o):
    return {'id': f'I{n}', 'title': f'Issue {n}', 'type': 'bug', 'severity': 'minor', 'priority': 'P3', 'area': 'APP', 'status': 'open', 'files': [f'src/f{n}.js'], **o}


def ids(batches):
    return [' '.join(i['id'] for i in b) for b in batches]


def two():
    return [issue(1, area='A', priority='P1'), issue(2, area='A'), issue(3, area='A'), *(issue(n, area='B', depends=['I1'] if n == 4 else []) for n in (4, 5, 6)),
            issue(7, status='needs-info'), issue(8, type='risk')]


def fix_in(team, iid, closed=True):
    """What a batch session leaves in its worktree: the issue moved to a story, closed by the hooks or not."""
    s = ts.from_issue(team, iid)
    if closed:
        s['tickets'][0]['status'], s['issues'][0]['status'] = 'done', 'fixed'
        ts.write_story(team, s)


def briefs(out):
    """The JSON list of briefs at the end of `run`'s output."""
    return json.loads(out[out.index('[\n'):])


class Project:
    """A git project whose .team/ is tracked, as in a real repository."""

    def __init__(self, case, issues, tracked=True):
        self.case, self.root = case, case.tmp('tt-triage-')
        self.team = join(self.root, '.team')
        os.makedirs(join(self.team, 'stories'))
        ts.write_backlog(self.team, {**ts.empty_backlog(), 'nextIssue': 100, 'issues': issues})
        ts.render_team(self.team)
        put(join(self.root, 'a.txt'), 'a\n')
        if not tracked:
            put(join(self.root, '.gitignore'), '.team\n')
        repo(self.root)

    def run(self, *args):
        return '\n'.join(tb.execute(self.team, list(args)))

    def refuses(self, rx, *args):
        with self.case.assertRaisesRegex(Exception, rx):
            self.run(*args)

    def batch(self, bid):
        return next((b for b in tb.view(self.team)['batches'] if b['id'] == bid), None)

    def with_issue(self, iid):
        return next((b for b in tb.view(self.team)['batches'] if iid in b['issues']), None)

    def issue(self, iid):
        return next(i for i in tb.view(self.team)['issues'] if i['id'] == iid)

    def backlog(self):
        return ts.read_board(self.team)['backlog']

    def git(self, *args):
        return git(self.root, *args)

    def commit(self, msg):
        self.git('add', '-A')
        self.git('commit', '-qm', msg)

    def worktree(self, branch='batch-b1'):
        wt = f'{self.root}-wt'
        self.git('worktree', 'add', '-q', '-b', branch, wt)
        self.case.addCleanup(shutil.rmtree, wt, True)
        return wt, join(wt, '.team')


class Triage(Case):
    def project(self, issues, tracked=True):
        return Project(self, issues, tracked)

    def test_group_one_file_never_in_two_batches_packed_by_area_up_to_the_cap_small_leftovers_together(self):
        g = tb.group([issue(1, files=['src/a.js:10']), issue(2, files=['./src/a.js'], area='DB'), issue(3, files=['src'], area='CI')], 1)
        self.eq(ids(g), ['I1 I2 I3'], 'a shared file or a parent folder keeps issues together, over the cap')
        many = [issue(n + 1) for n in range(8)]
        self.eq([len(b) for b in tb.group(many, 4)], [4, 4])
        self.eq(ids(tb.group([*many[:3], issue(11, area='CI'), issue(12, area='DOCS')])), ['I1 I2 I3', 'I11 I12'])

    def test_group_dependencies_first_inside_a_batch_batches_that_wait_on_each_other_are_merged_ranked_by_the_top_issue(self):
        self.eq(ids(tb.group([issue(1, depends=['I2']), issue(2)])), ['I2 I1'])
        a, b = [issue(n, area='A') for n in (1, 2, 3)], [issue(n, area='B') for n in (4, 5, 6)]
        a[0]['depends'], b[1]['depends'] = ['I4'], ['I2']
        self.eq(len(tb.group([*a, *b])), 1, 'a cycle between batches')
        b[1]['depends'], b[2]['priority'] = [], 'P1'
        self.eq([x[0]['area'] for x in tb.group([*a, *b])], ['B', 'A'])
        self.eq(len(tb.group([issue(1, depends=['I2']), issue(2, depends=['I1'])])[0]), 2, 'an issue cycle ends')

    def test_plan_every_open_issue_in_a_batch_the_rest_listed_as_left_out_an_invalid_backlog_is_refused(self):
        p = self.project(two())
        out = p.run('plan', '--lang', 'vi', '--project', 'Demo')
        self.match(out, r'B1 A \| Chạy được ngay \| – \| I1 I2 I3')
        self.match(out, r'B2 B \| Bị chặn \| – \| I4 I5 I6 \| I1 \(B1\)')
        self.match(out, r'Ngoài batch: I7 \(needs-info\), I8 \(risk\)')
        self.eq(p.git('status', '--porcelain'), '', 'the triage folder is git-ignored')
        bad = self.project([issue(1)])
        ts.write_backlog(bad.team, {**ts.empty_backlog(), 'issues': [issue(1, title='', area='low')]})
        bad.refuses(r'backlog\.json is invalid[\s\S]*area', 'plan')

    def test_run_collect_merged_results_come_from_the_stories_on_the_branch_and_only_a_merge_unblocks_the_next_batch(self):
        p = self.project(two())
        p.run('plan')
        out = p.run('run', 'all')
        self.match(out, r'B2 queued: waits for I1')
        brief = briefs(out)[0]
        self.eq(brief['source_branch'], 'main')
        self.match(brief['prompt'], r'^/technical-team:run batch B1 · A: I1, I2, I3\n')
        p.run('running', 'B1', '--session', 'local_1')
        p.refuses(r'already running', 'running', 'B1', '--session', 'local_2')
        self.match(p.run('run', 'B1'), r'B1 is running: not started')
        p.refuses(r'B1 is running', 'move', 'I2', 'new')

        wt, own = p.worktree()
        p.run('priority', 'I2', 'P2')
        self.match(brief['prompt'], r'the line `BATCH B1 DONE')
        pulled = ','.join(tb.pull(p.team, own))
        self.match(pulled, r'backlog copied')
        self.no_match(pulled, r'warning')
        self.eq(next(i for i in ts.read_board(own)['backlog']['issues'] if i['id'] == 'I2')['priority'], 'P2', 'the worktree gets the uncommitted triage')
        fix_in(own, 'I1')
        fix_in(own, 'I2', False)
        put(join(wt, 'a.txt'), 'fixed\n')
        git(wt, 'add', 'a.txt', '.team/stories')
        git(wt, 'commit', '-qm', 'I1')

        live = p.run('progress', 'B1', '--branch', 'batch-b1')
        self.match(live, r'B1 running: 1/3 closed\nI1 ok')
        self.match(live, r'I2 todo — intake', 'where the session is, from its worktree')
        self.eq([p.issue('I1')['state'], p.issue('I2')['state'], p.issue('I3')['live']], ['review', 'running', 'todo'])

        c = p.run('collect', 'B1', '--branch', 'batch-b1', '--note', 'I1=fixed: 12 tests pass', '--note', 'I3=checked: nothing to change')
        self.eq(p.issue('I3')['status'], 'open', 'only a check is closed by `checked`')
        p.refuses(r'nothing is running', 'progress', 'B1')
        self.eq((p.issue('I1')['note'], p.issue('I1')['commits'][0]['s']), ('12 tests pass', 'I1'))
        self.eq(p.batch('B1')['stat'], {'commits': 1, 'files': 1, 'add': 1, 'del': 1})
        self.match(p.run('summary'), r'B1 A \| To merge \| 1/3 passed, 2 not passed[\s\S]*- I1 passed: 12 tests pass \(')
        self.match(c, r'B1 review: 1/3 closed')
        self.match(c, r'I2 open — story todo: intake')
        self.match(c, r'I3 open — nothing to change')
        self.match(c, r'1 commit\(s\) on batch-b1')
        self.assertIs(p.batch('B1')['retry'], True)
        self.match(briefs(p.run('run', 'B1'))[0]['prompt'], r': I2, I3\n', 'a retry leaves out what passed on the branch')
        self.eq(p.batch('B2')['state'], 'blocked', 'fixed on a branch is not merged')
        p.refuses(r'not merged into the current branch', 'merged', 'B1')
        p.git('checkout', '-q', '--', '.team')
        p.git('merge', '-q', '--no-ff', '-m', 'merge', 'batch-b1')
        m = p.run('merged', 'B1')
        self.match(m, r'off the backlog: I1 I2')
        self.match(m, r'now ready: B2 \(queued by the user: run it now\)')
        self.eq(ts.drift_team(p.team, commits=[]), [], 'the board is in sync after the merge')

    def test_issues_on_one_file_share_a_story_grouped_in_the_brief_both_results_read_from_it(self):
        def g(issues):
            return ' '.join('+'.join(i['id'] for i in x) for x in tb.story_groups(issues))
        f = {'files': ['src/a.js:4']}
        self.eq(g([issue(1, **f), issue(2, files=['./src/a.js']), issue(3)]), 'I1+I2 I3')
        self.eq(g([issue(1, **f), issue(2, **f, type='enhancement'), issue(3, files=['src'])]), 'I1 I2 I3', 'another command, only the folder')
        self.eq(g([issue(1, **f), issue(2, depends=['I1']), issue(3, **f, depends=['I2'])]), 'I1 I2 I3', 'never before what it waits for')

        p = self.project([issue(1, **f), issue(2, **f), issue(3)])
        p.run('plan')
        self.match(briefs(p.run('run', 'B1'))[0]['prompt'], r': I1 \+ I2, I3\n[\s\S]*one story, one ticket')
        p.run('running', 'B1', '--session', 's')
        wt, own = p.worktree()
        s = ts.from_issue(own, ['I1', 'I2'])
        self.match(p.run('progress', 'B1', '--branch', 'batch-b1'), r'I2 todo — intake', 'live state of an issue in a shared story')
        s['tickets'][0]['status'] = 'done'
        for i in s['issues']:
            i['status'] = 'fixed'
        ts.write_story(own, s)
        git(wt, 'add', '.team/stories')
        git(wt, 'commit', '-qm', 'the fix')
        # A story with a key of its own is found too.
        o = ts.from_issue(own, 'I3')
        os.unlink(ts.story_path(own, 'I3'))
        ts.write_story(own, {**o, 'key': 'TMPL', 'tickets': [{**o['tickets'][0], 'id': 'TMPL-T1', 'status': 'done'}], 'issues': [{**o['issues'][0], 'ticket': 'TMPL-T1', 'status': 'fixed'}]})
        git(wt, 'add', '.team/stories')
        git(wt, 'commit', '-qm', 'more')
        c = p.run('collect', 'B1')
        self.match(c, r'B1 review: 3/3 closed')
        self.match(c, r'I2 ok.*\([0-9a-f]+\)', 'the commit of the shared story counts for both')
        self.no_match(c, r'warning')

    def test_a_git_ignored_team_is_linked_into_the_worktree_and_results_are_read_from_the_shared_board(self):
        p = self.project([issue(1), issue(2)], tracked=False)
        p.run('plan')
        p.run('running', 'B1', '--session', 's')
        wt, own = p.worktree()
        self.match(','.join(tb.pull(p.team, own)), r'shared board')
        fix_in(own, 'I1')
        c = p.run('collect', 'B1', '--branch', 'batch-b1')
        self.match(c, r'1/2 closed')
        self.match(c, r'closed but the branch has no commit')
        put(join(wt, 'b.txt'), 'b\n')
        git(wt, 'add', 'b.txt')
        git(wt, 'commit', '-qm', 'I2 fix')
        self.match(p.run('collect', 'B1'), r'warning: I2 has commits but is in no story')
        self.match(','.join(tb.pull(p.team, own)), r'1 commit\(s\) here are not in main')
        put(join(p.root, 'c.txt'), 'c\n')
        p.git('add', 'c.txt')
        p.git('commit', '-qm', 'main moves on')
        self.match(','.join(tb.pull(p.team, own)), r'not based on main')

    def test_a_failed_batch_runs_again_in_its_session_with_its_open_issues_only_plan_keeps_running_batches(self):
        p = self.project([issue(1), issue(2), issue(3, area='B')])
        p.run('plan', '--max', '2')
        p.run('running', 'B1', '--session', 'local_1')
        p.run('plan', '--max', '2')
        self.eq(p.batch('B1')['state'], 'running')
        self.match(p.run('collect', 'B1'), r'B1 failed: 0/2')
        p.run('close', 'I2', 'wontfix')
        b = briefs(p.run('run', 'B1'))[0]
        self.eq(b['send_to'], 'local_1')
        self.match(b['prompt'], r': I1\n')

    def test_a_new_issue_on_a_file_that_a_running_batch_changes_waits_for_that_batch(self):
        p = self.project([issue(1), issue(2)])
        p.run('plan')
        p.run('running', 'B1', '--session', 's')
        b = p.backlog()
        b['issues'] += [issue(9, files=['src/f1.js:7']), issue(10)]
        ts.write_backlog(p.team, b)
        self.match(p.run('plan', '--max', '1'), r'\| B2 APP \| Blocked \| – \| I9 \| I1 \(B1, same file\)')
        self.eq(p.batch('B3')['state'], 'ready')
        self.match(p.run('run', 'B2'), r'B2 queued: waits for I1')
        p.run('reset', 'B1')
        self.eq(p.batch('B2')['state'], 'ready')

    def test_a_check_closes_itself_when_all_of_it_was_looked_at_and_is_never_sent_again(self):
        p = self.project([issue(1, type='check', files=['src/a.js']), issue(2, files=['src/a.js'])])
        p.run('plan')
        p.run('running', 'B1', '--session', 's')
        p.run('collect', 'B1', '--note', 'I1=checked: works as asked', '--note', 'I2=failed: red')
        self.eq(p.backlog()['issues'][0]['status'], 'verified')
        for k in (1, 2):
            self.match(briefs(p.run('run', 'B1'))[0]['prompt'], r': I2\n', f'retry {k}')
            p.run('running', 'B1', '--session', 's')
            self.match(p.run('collect', 'B1', '--note', 'I2=failed: red'), r'I1 ok — works as asked')

    def test_plan_again_keeps_a_queued_run_unless_its_group_now_holds_something_else(self):
        p = self.project([issue(1), issue(2, depends=['I1'])])
        p.run('plan', '--max', '1')
        p.run('run', 'all')
        p.run('running', 'B1', '--session', 's')
        p.run('plan', '--max', '1')
        q = p.with_issue('I2')
        self.eq([q['state'], q['queued']], ['blocked', True])
        b = p.backlog()
        b['issues'].append(issue(9, files=['src/f2.js']))
        ts.write_backlog(p.team, b)
        self.match(p.run('plan', '--max', '1'), r'not queued any more: ask the user')
        self.assertIs(p.with_issue('I2')['queued'], False)

    def test_apply_a_batch_emptied_by_the_moves_is_left_out_of_the_run_and_may_be_filled_by_a_later_move(self):
        p = self.project([issue(1), issue(2), issue(3)])
        p.run('plan', '--max', '1')
        out = p.run('apply', 'move I1 B2', 'run B1 B2')
        self.match(out, r'B1 emptied by the moves: not started')
        self.match(out, r'"batch": "B2"')
        self.assertIsNone(p.batch('B1'))
        p.run('apply', 'move I3 B2', 'move I1 B3')
        self.eq(p.batch('B3')['issues'], ['I1'])
        p.refuses(r'B9: no such batch', 'apply', 'move I1 B2', 'run B9')
        self.eq(p.batch('B3')['issues'], ['I1'], 'nothing applied for an unknown batch')

    def test_reset_never_turns_unmerged_fixes_on_a_shared_board_into_done_work(self):
        p = self.project([issue(1), issue(2, depends=['I1'])], tracked=False)
        p.run('plan', '--max', '1')
        p.run('running', 'B1', '--session', 's', '--branch', 'gone')
        fix_in(p.team, 'I1')
        p.refuses(r'I1 fixed but not merged', 'reset', 'B1')
        self.eq(p.batch('B2')['state'], 'blocked')
        self.match(p.run('reset', 'B1', '--discard'), r'open again: I1')
        self.eq([p.batch('B1')['state'], p.batch('B2')['state']], ['ready', 'blocked'])
        b = ts.read_board(p.team)
        self.eq([len(b['stories']), ts.validate_backlog(b['backlog']), ts.from_issue(p.team, 'I1')['key']], [0, [], 'I1'], 'it can start over')

    def test_reset_after_a_story_was_begun_the_issue_stays_runnable_also_when_planned_again(self):
        p = self.project([issue(1), issue(2)], tracked=False)
        p.run('plan', '--max', '1')
        p.run('running', 'B1', '--session', 's')
        ts.from_issue(p.team, 'I1')
        p.run('reset', 'B1')
        p.run('plan', '--max', '1')
        b = p.with_issue('I1')
        self.eq(b['state'], 'ready')
        self.match(p.run('run', b['id']), r'I1 → `\.team/stories/I1\.json`\. Resume that story')

    def test_page_the_severity_order_is_the_schemas(self):
        order = ','.join(f"'{x}'" for x in ts.SEVERITIES)
        self.assertIn(f'[{order}].indexOf(i.severity)', read(join(ROOT, 'skills/triage-board/assets/board.html')))

    def test_a_partial_merge_leaves_what_did_not_pass_in_a_batch_that_can_run(self):
        for tracked in (True, False):
            with self.subTest(team='tracked' if tracked else 'shared'):
                self.partial_merge(tracked)

    def partial_merge(self, tracked):
        p = self.project([issue(1), issue(2, files=['src/x.js', 'src/y.js']), issue(3, depends=['I2']), issue(4), issue(5)], tracked=tracked)
        p.run('plan', '--max', '1')
        p.run('apply', 'move I2 B1', 'move I5 B1')
        p.git('checkout', '-qb', 'work')
        fix_in(p.team, 'I1')
        s = ts.from_issue(p.team, ['I2', 'I5'])
        put(join(p.root, 'a.txt'), 'b\n')
        p.commit('I1')
        p.git('checkout', '-q', 'main')
        p.run('running', 'B1', '--session', 's', '--branch', 'work')
        p.run('collect', 'B1')
        p.git('merge', '-q', '--no-ff', '-m', 'merge', 'work')
        to = re.search(r'not passed: I2 I5 → (B\d+)', p.run('merged', 'B1'))[1]
        self.eq([p.batch('B1')['state'], p.batch('B1')['issues'], p.batch(to)['state']], ['done', ['I1'], 'ready'])
        dep = p.with_issue('I3')
        self.eq([dep['state'], [w['batch'] for w in dep['waits']]], ['blocked', [to]])
        # Grouping again keeps them, in one batch as they share a story, over the cap.
        p.run('plan', '--max', '1')
        b = p.with_issue('I2')
        self.eq([b['issues'], b['state']], [['I2', 'I5'], 'ready'])
        prompt = briefs(p.run('run', b['id']))[0]['prompt']
        self.match(prompt, r': I2 \+ I5\n')
        self.match(prompt, r'I2 \+ I5 → `\.team/stories/I2\.json`\. Resume that story')
        # Closed there → off the plan; a story of nobody's batch never enters it.
        for i in s['issues']:
            i['status'] = 'fixed'
        s['tickets'][0]['status'] = 'done'
        ts.write_story(p.team, s)
        fix_in(p.team, 'I4', False)
        p.run('plan', '--max', '1')
        self.eq([i for x in tb.view(p.team)['batches'] for i in x['issues']], ['I3'])

    def test_a_retry_resumes_the_stories_the_batch_opened_on_its_branch_or_left_uncommitted_in_its_worktree(self):
        p = self.project([issue(1), issue(2, files=['src/x.js']), issue(3, files=['src/x.js']), issue(4)])
        p.run('plan')
        wt, own = p.worktree('work')
        fix_in(own, 'I1', False)
        git(wt, 'add', '-A')
        git(wt, 'commit', '-qm', 'I1 begun')
        p.run('running', 'B1', '--session', 's', '--branch', 'work')
        p.run('collect', 'B1')

        def prompt():
            return briefs(p.run('run', 'B1'))[0]['prompt']
        self.match(prompt(), r'Already in a story[^\n]*: I1 → `\.team/stories/I1\.json`\. Resume')
        ts.from_issue(own, ['I2', 'I3'])
        self.match(prompt(), r'I1 → `[^`]*I1\.json`, I2 \+ I3 → `[^`]*I2\.json`\. Resume')
        p.git('worktree', 'remove', '--force', wt)
        self.match(prompt(), r': I1 → `[^`]*I1\.json`\. Resume', 'from the branch alone')

    def test_the_user_closes_an_issue_while_its_story_is_only_on_the_branch_closed_there_too_after_the_merge(self):
        p = self.project([issue(1), issue(2)])
        p.run('plan')
        p.git('checkout', '-qb', 'work')
        fix_in(p.team, 'I1')
        fix_in(p.team, 'I2', False)
        p.commit('I1')
        p.git('checkout', '-q', 'main')
        p.run('running', 'B1', '--session', 's', '--branch', 'work')
        p.run('collect', 'B1', '--note', 'I2=failed: no bug')
        p.run('close', 'I2', 'not-a-bug')
        self.match(p.run('collect', 'B1'), r'2/2 closed', 'collected again, it stays closed')
        p.git('checkout', '-q', '--', '.team/TASKS.md', '.team/ISSUES.md', '.team/backlog.json')
        p.git('merge', '-q', '--no-ff', '-m', 'merge', 'work')
        ts.write_backlog(p.team, {**p.backlog(), 'issues': [issue(2, status='not-a-bug')]})
        p.run('merged', 'B1')
        story = next(s['data'] for s in ts.read_board(p.team)['stories'] if s['data']['key'] == 'I2')
        self.eq([p.issue('I2')['status'], story['status'], len(p.backlog()['issues'])], ['not-a-bug', 'done', 0])
        p.refuses(r'an issue of a story is changed there', 'close', 'I1', 'wontfix')

    def test_a_check_own_item_with_no_story_its_needs_asked_first_closed_as_verified_by_its_result_over_without_a_merge(self):
        p = self.project([issue(1, type='check', files=['src/a.js'], accept='The list opens', needs='App on :3000, signed in'), issue(2, type='check', files=['src/a.js'])])
        p.run('plan')
        with self.assertRaisesRegex(Exception, 'is a check'):
            ts.from_issue(p.team, ['I1'])
        out = p.run('run', 'B1')
        self.match(out, r'B1 needs first \(I1\): App on :3000, signed in')
        prompt = briefs(out)[0]['prompt']
        self.match(prompt, r': I1, I2\n', 'checks on one file are not joined')
        self.match(prompt, r'I1, I2: a check, nothing to build')
        self.no_match(prompt, r'from-issue')
        self.match(prompt, r'I1: App on :3000, signed in')
        p.git('branch', 'batch-b1')
        p.run('running', 'B1', '--session', 's')
        self.match(p.run('collect', 'B1', '--branch', 'batch-b1', '--note', 'I1=checked: opens', '--note', 'I2=not run: no device'), r'B1 review: 1/2')
        self.assertIs(p.batch('B1')['retry'], True)
        self.no_match(p.run('run', 'B1'), r'needs first', 'what was checked is not asked for again')
        p.run('running', 'B1', '--session', 's')
        self.match(p.run('collect', 'B1', '--note', 'I2=checked: fine'), r'^B1 done: nothing to merge\nI1 ok — opens')
        self.eq(p.batch('B1')['state'], 'done')
        self.eq(p.issue('I1')['note'], 'opens', 'what was checked stays')
        self.eq([i['status'] for i in p.backlog()['issues']], ['verified', 'verified'])

    def test_apply_edits_first_unknown_lines_refused_a_file_conflict_is_warned_about(self):
        p = self.project([issue(1), issue(2, files=['src/f1.js']), issue(3)])
        p.run('plan')
        p.refuses(r'apply: "merged B1"', 'apply', 'move I1 new', 'merged B1')
        self.eq(len(p.batch('B1')['issues']), 3, 'nothing applied when a line is refused')
        out = p.run('apply', 'run B2', 'move I1 new', 'priority I3 P1', 'close I2 duplicate')
        self.match(out, r'I1 → B2\nwarning: I1 shares a file with I2')
        self.match(out, r'"batch": "B2"')
        self.match(read(join(p.team, 'ISSUES.md')), r'\| I2 \|.*duplicate')
        p.refuses(r'wontfix', 'close', 'I3', 'fixed')
        p.run('apply', 'move I1 I3 new')
        self.eq(len([b for b in tb.view(p.team)['batches'] if 'I1' in b['issues'] and 'I3' in b['issues']]), 1, 'moves to `new` in one line share one batch')

    def test_page_data_is_embedded_inert_in_the_boards_language_and_its_script_parses(self):
        p = self.project([issue(1, title='</script><b>$& x', desc='a $1 <img onerror=x>')])
        p.run('plan', '--lang', 'vi', '--project', 'A<b>')
        html = read(tb.page_path(p.team))
        self.match(html, r'<html lang="vi">')
        self.match(html, r'<title>A&#60;b&#62; triage</title>')
        self.no_match(html, r'__(DATA|TITLE|LANG)__')
        self.eq(html.count('</script>'), 1, 'an issue cannot end the script')
        code = re.search(r'<script>([\s\S]*)</script>', html)[1]
        self.assertIn(node_check(code), ('', None), 'the script parses')
        self.eq(json.loads(re.search(r'const D=(.*);\n', code)[1])['issues'][0]['title'], '</script><b>$& x')
        self.match(code, r"merged '\+d\.merge")

    def test_run_an_issue_somebody_works_on_in_a_story_outside_the_batch_is_not_started_a_second_time(self):
        p = self.project([issue(1), issue(2)])
        p.run('plan')
        ts.from_issue(p.team, 'I1')
        out = p.run('run', 'B1')
        self.match(out, r'B1 not started: I1 \(story I1\)')
        self.no_match(out, r'"prompt"')
        p.run('reset', 'B1')  # the user says that work is dead: the batch resumes the story
        self.match(p.run('run', 'B1'), r'Already in a story[^\n]*I1\.json')


if __name__ == '__main__':
    main()
