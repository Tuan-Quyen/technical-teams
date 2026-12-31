# Changelog — technical-team plugin

Format: each release lists **Breaking**, **Deprecated**, **Removed**, **Migration** when they apply. Public names and paths are pinned in `tests/contract.json`.

## 0.49.1 — 2026-12-31 (no qa for a trivial change, and the scripts are Python)

qa ran, and the user was asked, for changes of a label or a colour that nothing else depends on.

### Breaking

- **The hook and scripts need `python3` ≥ 3.9 on the PATH** (standard library only); Node is not used any more. The commands are `team_state.py`, `triage_board.py`, `control.py` and `retro_miner.py`, with the same arguments. Without `python3`, common on Windows, the hook does not run and refuses nothing.

### Changed

- **A trivial change passes without qa**, also a fix after a qa FAIL: only display text or a few visual values, and nothing else affected (diff and usage search). code-reviewer confirms it, or asks for qa. Never for logic, state, API, navigation, auth, payment, schema, dependencies, config or a value that drives behaviour. `+qa` always wins; no other gate is skipped.
- Trivial and logic mixed → one short smoke of the logic parts; a feature's first qa run stays its E2E.
- The prompts and every `description` are shorter; no rule changed by that.

### Added

- `team_state.py accept <KEY> qa --trivial "<reason>"`: qa PASS without a run, the reason in the story's `decisions`. Refused without a reason, for another gate, before code-reviewer's PASS at this round, and over a `PASS (not run: …)` or a FAIL of this round. The next build ends that PASS.

## 0.49.0 — 2026-12-30 (one go for the plan, just enough tests, and the look is seen first)

A retro of a personal desktop app built with `new`: six approvals in 15 minutes before any code, 22,265 lines of tests for 24,280 lines of code, CI nobody asked for that used up the GitHub quota, a UI rejected at first sight, and stories left open with nobody told.

### Breaking

- **One go before the build.** ba, architect, designer and pm hand their drafts on; the user sees spec, stack, design and tickets together, once (`new`, `feature`). Asked apart: what cannot be undone, a change of the goal, the pick of the look. A gap with a good enough recommendation becomes an assumption. `fix` and every fix round still ask.
- **A new UI's builder is refused** until the user picked from a page of working samples and `DESIGN.md` was written from it. To skip: a line in `decisions` with `skip: "design-options"`, for every story on the board. A repo that has a UI already is not affected.
- **`untested` is gone**, with the rule that a test carries its AC's ID. `uncovered-ac` (an AC in no ticket) stays.

### Changed

- **Just enough tests** is the one level, in `specialist-rules`: main logic and what is easy to get wrong, one E2E for a big feature's main flow, one test per bug. Performance runs, flaky-test hunts and runs on each real system only when asked. Reviewer and qa ask for no more, and name tests that are superfluous.
- **No CI unless the user asks**: `new` and `infra` (ship) only make the app run or package on this machine, and no `contract.accept` needs CI, a machine or an account the user does not have.
- `PASS (not run: …)` is stored as `NOT-RUN` with its checks and replaces an older FAIL; the story stays open until the user accepts. code-reviewer returns only PASS or FAIL.
- Designer shows three samples instead of five, asks which product of the same kind the user knows, and no longer stops for the names of the styles.
- A first milestone that is only the technical frame is shown as "not a version to judge yet", with what is missing.

### Added

- A session whose story waits only for checks not run is sent back once to ask the user; session start names it too.
- After `git merge`, `git pull` or `gh pr merge`, and in `team-state.mjs report`: the stories built but not closed, each with why.
- ba asks for a sample of "good enough" when a result is judged by eye or taste, and writes an AC for the wait of a slow service; qa sees one real run of it (asked first when it costs money or quota).

## 0.48.6 — 2026-12-28 (the guard works from any folder of the repo, and says why a ticket stays open)

A day of real sessions left tickets open after their gates passed: a hand-back from a subfolder never reached the board, and a shell command that also called `team-state.mjs` could write the board past every check.

### Changed

- **A shell write to the board is refused also when the command calls `team-state.mjs`.** Only the CLI call itself is exempt: write with Write/Edit, then run `render` in its own command. `render > .team/TASKS.md` is refused too.
- **`Proceed:` and the temp-patch check cover the whole git repo**, not only the folder the agent's shell stands in. In a monorepo, a specialist's write to another project's folder needs the user's go, and a patch left there holds back the hand-back.

### Added

- **`ticket-not-built`**: a ticket still `doing` after its review and every gate passed, because its builder handed back `needs-input` and never `done`, is told after the next board write, at session start and in `team-state.mjs drift`. When a ticket closes is unchanged.

### Fixed

- A spawn or hand-back from a subfolder reaches the project's `.team/`: the hook looks up to the git root (a worktree's own root), never past it.
- A leftover temp patch in a file whose name has accents (`chào.js`) is found.

## 0.48.5 — 2026-12-27 (the plan check names an AC no ticket holds, or no test names)

### Added

- **`uncovered-ac`**: when a story or its spec is saved, and in `team-state.mjs check`, the ACs of its spec (`work/<KEY>.md`) that are in no ticket's `acs` are named. A warning, never a block; a dropped ticket covers nothing.
- **`untested`**: a test that proves an AC carries `<KEY>-AC<n>` in its name (`CART-AC2`; `_` and any case count). On a builder's or qa's hand-back the hook notes the ACs of built tickets that no test names, and the orchestrator settles them before the gates; `check` prints them as `untested-ac`. A check by hand is a `contract.accept` line that names the AC. A warning, never a block.

## 0.48.4 — 2026-12-25 (the hub is a control center you can read at a glance)

The page listed batches and little else: a story in progress was a click away, a ticket could not be started from where it is listed, an enhancement offered "Run fix", and every question pointed to the Main Session, also when a batch's own session asked it.

### Changed

- **New page**, in the user's approved design (light, dark, phone; Vietnamese and English): Overview, Needs you, Work, Feature, Timeline, Documents, and one record at the right for any batch, story, issue, task or finding.
- **Batches and tickets share one page**, each as a board or a list. A ticket, issue or task, starts on its own from its card.
- **Charts of the real board**: tickets by state (press a slice for the list), issues passed by each report, progress per batch, when each batch ran, tickets by priority and state.

### Added

- Stories in progress are on the Overview with the current step, the tasks done and when they last changed.
- An enhancement says **Build the feature**, not "Run fix".
- A question names the session that waits for the answer; a listed option is copied with one click.
- Before a merge or a run alone, the record says what it frees and which running work changes the same files.
- The Timeline names what looks wrong: a batch that fails again and again, a question left waiting, two runs on one file.

## 0.48.3 — 2026-12-25 (the hub runs on your computer and follows every command)

The control center was an artifact: it lived in the claude.ai organization of the account, stood still until a session published it again, and only `/technical-team:control` did that.

### Breaking

- **The hub is no artifact any more.** A small Node server (`scripts/hub.mjs`, `localhost`, started by `control.mjs open`) shows it; nothing is published. `control.mjs page`, `published` and `apply` are gone, and `triage-board.mjs published` with them. An artifact made before stays on claude.ai until you delete it. It cannot be opened from another device, and a cloud session has none.

### Added

- **A click reaches the chat.** `control.mjs wait` runs in the background of the Main Session and ends when you click something for Claude (batch, fix, story, triage); that end wakes the chat with the brief. Clicks made while it works queue up. The page says whether a chat is connected.
- **Statuses, merges and cancels need no Claude**: the server does them at once, and asks on the page first where there is a risk.
- **The page is live**: it reads the board every 2 seconds, at no token cost.
- **Every pipeline connects the hub** (run-kit §2 *Task list and hub*): `run`, `feature`, `fix`, `infra`, `new` and `triage`, before the first spawn. It never stops work.
- **`Stop` hook**: the chat that takes the clicks is sent back once when its wait is over.
- `work` takes a `ticket`: build one ticket of a story.
- **The designer's five styles open from the hub** (`.team/work/design-options.html`), at an address of their own, until one is picked.
- **The log cleans itself**: past 4,000 lines, `control/events.jsonl` keeps its last 2,000 when the hub starts, plus every command and finding still open.
- A triage clicked on the hub always groups batches, also with fewer than 5 issues; a batch run in a terminal is recorded with its branch, and its result goes through `control.mjs report`, so the page and its charts show both.
- Only the page itself can send a command: the server listens on this computer alone, its address holds a key, and it refuses other origins and host names.

### Fixed

- A story worked on in a git worktree outside a batch was missing from the hub. It is shown now with its branch, without the buttons that would act on the main checkout.

## 0.48.2 — 2026-12-25 (stories close when they should, prompts that agree)

An audit of the whole plugin: every fault below was reproduced on the real hook or script, or is two files that said different things.

### Fixed

- **Gates that finish together no longer lose a verdict**: each hook read and wrote the story without the lock, and with three gates ending at the same moment 11 of 25 test runs left the ticket `doing` for good. The hooks' board changes now take `withLock`.
- **A conceded challenge closes the story.** The gate's PASS came while the finding was still `challenged`, and nothing looked again once it was `rejected`; the hook now does after each story write.
- **`- **Verdict:** PASS` counts**: bold or code marks around a Handoff field were read as no verdict.
- **Another agent's temp patch does not hold back code-reviewer or security**, which write no file; their PASS was dropped.
- The shell guard refuses only a real `git commit` / `git push` (not `git log --grep commit` or a path with `push` in it), and lets `git rm --cached` and `docker run --rm` name a board file.
- `outside` leaves out a file the builder only read in the shell, and handles file names with accents.
- `fix I<n>` starts with code-reviewer only; qa joins when the diff calls it, as the flow says.
- `review`, `test` and `standup plan` named the wrong step of their parent (`standup plan` would have built before the sprint was agreed). A test checks the blocks' parent steps.
- The triage board does not start a batch whose issue is already in a story outside it.
- **Retro miner**: commands run through the Skill tool count as commands (they were "unknown skills" and "never used"), escaped bugs come from the JSON board (always 0 before), and refusals of today's guard are recognised.

### Changed

- **Less overscope**: developer handles the states its change can reach, not a fixed list; a missing unit test is named in `/test` only, never a gate's finding; `/review` offers its findings one way (the bar, then the user's pick), not a triage run.
- **One order per rule**: a file outside the ticket is asked for before it is touched; the orchestrator asks no pipeline question before the intake; `infra` starts with the intake too; qa's mode scopes live in `team-qa.md` only.
- code-reviewer reports a defect a user could trigger with its call path, so it blocks, instead of waiting for qa while its own PASS closes the story.

## 0.48.1 — 2026-12-25 (intake first, nothing written before your go, three hand-written files)

The orchestrator picked a pipeline before it knew the scope, a contract could leave out what will not be done, every bug paid for a debugger even when the output already showed the wrong line, and "touch only the ticket's files" was a prompt rule nobody checked.

### Breaking

- **`contract.out` is required**: the hook refuses a builder's spawn while it is empty, as it does for `contract.accept`. An open story needs the line before its next build.
- **Every step stops before it writes.** The user sees a short list (what, in which files) and answers; the brief then carries `Proceed: <their words>`. The hook refuses a builder's spawn, and any specialist's Write/Edit in the project, without that line. The board, its views and what scripts generate are exempt; a specialist's shell command is not covered by the hook. A batch session shows one list for all its issues.
- **Three hand-written files instead of nine**: `.team/work/<KEY>.md` (one per story: Spec by ba, Design by architect, Screens by designer, Decisions), `.team/ARCHITECTURE.md` (tech stack, folder structure, named design pattern, conventions, commands, decisions) and `.team/DESIGN.md` (with a UI). `PRODUCT.md`, `test-env.md`, `requirements/`, `system-design/`, `frontend-design/`, `adr/`, `.team/docs/` and the retrospect report file are no longer written or read. A project that has them keeps them untouched; its `ARCHITECTURE.md` needs one rewrite to the new sections (the session start names it).
- `team-state.mjs words` is replaced by `docs`.

### Added

- **Intake** (run-kit § The flow 1, `references/intake.md`), before the pipeline is picked: read the request and the code, draft the contract, ask only the gaps that change the work, one question at a time, and redraft after each answer. It stops when nothing is guessed, not at a number of questions; 5 is only the limit at which it proposes a split or a spec. The user sees three lines: do, done when, not doing.
- **`outside` on a ticket** (hook): files the builder changed that no ticket of its story lists, tests, docs and lockfiles left out. The orchestrator settles each before the gates: a reason → the ticket's `files`, none → taken out. Only files this builder edited or named in a shell command count, so the user's own changes in the tree do not. A noted file stays until it is listed or taken out, whoever hands back next.
- **Each document has its own intake**, asked by its owner before the draft: ba about the problem and the result, architect about reuse, data and stack, designer about feeling, material and effects. One question at a time; no open question is left in a file.
- **Style by five options** (designer): after the intake, one local HTML page shows the same real screen in five working styles that differ in material and layout; the user picks, mixes, or turns them all down for five new ones.
- **The documents are kept tidy by code**: after a write the hook names missing, unknown, misplaced or empty sections, more than 12 ACs, sizes and dead paths; a done story's file and the page of options go to `archive/` by themselves; a file whose story is gone is drift.
- **One live spec per behaviour**: a new spec lists the old ACs it takes over in `### Replaces`. When its story is done the hook removes them from the old spec in `archive/`, and deletes that file when no AC is left. A dropped story removes nothing; its file goes to `archive/dropped/`. A partly dropped one waits in `work/` until its spec holds only what was built (`team-state.mjs settle <KEY>`). Without `.team/` in git the removed text is gone.
- **A spec that changes after the go** has its own steps (`references/intake.md`): the user sees the ACs added, changed and removed; a Design or Screens it touches is marked `recheck`, and the hook refuses a builder until it is settled.
- **`folders` on a story** (hook): new folders the tree in `ARCHITECTURE.md` does not show, settled before the gates.

### Changed

- **Agent descriptions name the job role only**, each with `Use PROACTIVELY`; the procedure stays in the agent's own sections.
- **An agent is called for its judgement, not because a file is its own**: the orchestrator writes small settled edits (an AC, a wording, a folder, a few README lines, an issue the user picked) after the go, instead of a spawn.
- `retrospect` keeps only the latest digest; it holds the metrics of the one before. `close-sprint --delete` no longer deletes specs.
- **The retrospect report is the reply**, not a file; full drafts and diffs are written only for the proposals the user picks.
- Replies to the user are short item lists, `none` for an empty group.
- **The debugger runs when a bug's cause is not known.** Output that shows the wrong line itself → straight to the owner, whose regression test must fail as described, or the bug goes back to the debugger.
- No row for "one small code change": the route follows from the contract, and a flow with nothing triggered is already developer → checks → code-reviewer.
- `from-issue` stories start at `intake`.

## 0.48.0 — 2026-12-25 (the loop converges)

176 review and QA findings of recent stories (PromptStore, o2o `mobile`), classified by hand: 86 were not worth fixing, 13 came from an earlier fix, and 41 of the 62 real bugs the diffs caused were tagged non-blocking. Leftovers were imported as issues without being asked for, and `round` stayed 0 through a dozen FAILs because the orchestrator had to raise it.

### Breaking

- **`round` is the hook's**: the first builder `done` after a FAIL at the current round raises it, once per batch. A write that changes `round` is refused.
- **A blocking finding needs `file` (`path:line`) and `detail`** (the scenario) besides `test`; checked when it is written, so existing stories stay valid. `test` may be the call path where the code cannot be run.
- **Nothing a review or test finds becomes an issue unless the user picks it**, from those that pass the bar: check-only `review` and `test` no longer import what is left open, `/test` failures and `release` blockers included.

### Changed

- What a gate reports and what blocks has one home, `specialist-rules` *What a gate reports*: a concrete failure or nothing; blocking = caused or exposed by the diff and breaks an AC, gives a wrong result, loses data, opens a security hole or weakens a test; pre-existing never blocks; `PASS` with no finding is a good result.
- **A fix is proposed only for a blocking finding**, and it is the smallest change that stops the failure shown. A non-blocking one is a line in the report and goes to no builder unless the user picks it (seen on o2o `mobile`: a review that passed sent four spacing and font-size remarks into a fix batch of about ten files).
- From round 2 a gate checks the known findings, the batch's diff and the same root cause elsewhere; qa also continues a flow a listed finding had cut short.
- A closed story keeps its rejected, deferred and open non-blocking findings (the sprint archive too), so later reviews do not report them again.
- A builder's `done` after code-reviewer's PASS at the same round drops that PASS: the new diff is unreviewed.
- Risk and known-limit sections are left out when there is nothing to say.

## 0.47.2 — 2026-12-24 (an issue has to be needed; the hub's buttons reach the chat)

On PromptStore the team recorded 88 issues: 86 minor or trivial, 45 of them debt, and 51 ended as `wontfix` or `duplicate`. Nothing asked whether the app needs the work: each batch was told to list whatever it noticed, "seen or inferred", and the import added every line.

### Added

- **The bar** (run-kit `workspace.md`): an issue nobody asked for is created only when it was seen to happen, hurts someone using the app today, concerns a feature the app still has, and costs less to fix than it hurts. Below it → one line in the report. A security hole or data loss that could not be tried goes to the user.
- The hook refuses a new issue without `seen` and `hurts`, a trivial one, and debt or an enhancement the user did not ask for (`source: user…`). Issues already on the board and risks are not affected.
- Triage first names the open issues below the bar and asks once whether to close them; they are not described, ranked or batched before that.

### Changed

- A batch reports only a bug it saw outside its issues; a small part of a check that was not reached is said in the result, not made a new check.
- pm: P1 = a main flow broken, data lost or a hole open, ahead of anything new.

### Fixed

- **A click on the hub was refused with "Chưa gửi được (invalid)"**: the page redrew before it sent, so the comment was anchored to a button no longer on the page. It is anchored to the view then. Buttons also work where the page is opened over plain http.
- A shell command that only prints the board (`print(json.dumps(…))`) was refused as a write to it.

## 0.47.1 — 2026-12-24 (control center: one page per project)

The board page of 0.47.0 covers batches only, and the session had to read each request and carry it out by hand.

### Added

- **`/technical-team:control`** and skill `control-center`: one private artifact per project, created or updated by the command, a hub: an overview (a status bar of the batches, what needs the user, what to run next, what runs, and the finished batches with a button that archives them with their sessions), a board as a list or columns, stories with each ticket in detail, documents and the log, reached from a drawer. It shows, moves statuses (issue, ticket) and runs: a batch, the fix of one issue (a batch of its own), a story, a retry, a merge, a cancel. It adds and edits nothing: new issues, documents and answers belong to the chat, and the page only shows that something waits. A click goes to the chat session as a comment; nobody writes a prompt.
- **`scripts/control.mjs`** runs each command, checks its effect and only then reports `done`; every state goes to `.team/control/events.jsonl`. A command sent twice runs once; one whose process died is `unknown`, never `done`. A batch or story to work on is `handed` to the session with its brief, and done only when the board shows it began. `report <B>` puts a batch session's last message on the board, findings included.
- **Merge from the page**: `--no-ff`, the project's own check, then the commit; a conflict or a red check leaves the base branch untouched. Never pushes.
- **Check issues** (seen on PromptStore: a batch of live checks left its issues open and its stories `todo` although most was checked): type `check` = nothing to build. No story (`from-issue` refuses), qa runs it in `QA mode: check`, and it closes as `verified` once all of its `accept` was looked at; a batch of checks alone ends without a merge. A part that was not reached is `failed — not run` or a new check, never a silent pass.
- **`needs`** on an issue: what must be up before it can be worked on (app, sign-in, device). The page and `triage run` ask about it before the batch starts, and the session looks first.
- A migration that dba built is passed by a separate dba gate, never by the builder's own `Verdict:`.
- qa reads the condition that triggers a behaviour before it spends a paid or long run on it; dba proves a migration on an embedded database when no server is at hand, from empty and with the platform's default grants on and off.
- **`team-state.mjs merge-backlog`**: two branches that both take issues off `backlog.json` conflict as text (seen on PromptStore, two batches); it merges by issue ID and renders the views. The page's merge uses it, and keeps backlog changes not committed yet. The same field changed to two values, or one new ID used twice, still stops the merge.

### Changed

- `triage/board.json` is written aside and renamed, so a reader never sees half a file.

## 0.47.0 — 2026-12-24 (triage groups batches, renders its own board, runs a batch per session)

From a PromptStore triage (84 issues): qa cost ~345k tokens and pm ~137k (one Edit per issue), then the session wrote a 28 KB board page by hand, copied the issues into its database twice, and filled descriptions, files and acceptance in a second pass. It batched 24 of 55 open issues.

### Added

- **Skill `triage-board`** with `scripts/triage-board.mjs` (no dependency) and one page template. `plan` groups every open issue: a shared file keeps issues in one batch, then by area (up to 6), batches that wait on each other are merged. Every command re-renders `.team/triage/index.html` and prints a markdown summary; no agent writes HTML.
- **The page** opens on a Kanban board: a column per state (waiting, ready, running, to merge, done), a group per batch, a card per issue. Drag a ready batch to Running to start it, a passed one to Done to merge it (both ask first), an issue to another batch to move it. A second tab draws the batches as a git graph, where a blocked batch hangs by a line from the issue it waits for; a third is the list. One sentence on top says what needs you and what can start. A batch with failed issues offers the retry first and says what a merge would bring in. A side pane holds an issue's result, acceptance, description, files and dependencies in both directions; multi-select, shortcuts and search. Priority, batch and close edits are staged in place and sent once.
- **Status and results**: every batch and issue shows its status in words; a batch has a report (passed / failed, time, commits, files and lines changed, branch, session), an issue its evidence and commits. `collect` takes commits and diff size from git; `progress` shows the same while a batch runs.
- **`triage run <B…|all>`**: one session, worktree and branch per batch, started with `/technical-team:run batch B<n>: …`; blocked batches queue. `collect` reads each issue's result from the stories on the branch; `merged <B>` syncs the backlog and unblocks the next batches; a retry sends only the open issues.
- From the first batch run on PromptStore (5 issues, about 16 minutes, on that project's own page): a batch is over only at `BATCH <B> DONE` (a session's turn ends several times while its agents work); a request from the page starts as a session card the user presses; `pull` warns when the worktree is not cut from the board's base; `collect` warns about an issue with commits but in no story; findings outside the batch come back as `NEW …` lines to import.
- The qa gate (and the designer suggestion) also fires on a screen named by its file: `SessionPage.tsx`, `ResultView.tsx`, `cart_screen.dart`. Before, only folders counted (`screens/`, `pages/`…), so a batch that changed focus and warnings under `src/features/` ran without qa.
- A defect the diff causes that the reviewer only infers from the code is tried by qa before the story closes (on PromptStore a second Enter cancelled the run just started; it had passed as a remark). Checks run one after the other, not in parallel, so load does not fail tests.
- `backlog.json` is changed under a lock, so batches that share a git-ignored `.team/` do not undo each other's moves. A new issue on a file that a running or unmerged batch changes waits for that batch. A retry's prompt holds only the issues that did not pass.
- `closed` dates are the user's local date, not UTC's.
- `run` takes `batch B<n>: I…` and runs each story through its own command, never `triage` again.
- **Issues on the same file share one story**: `from-issue I3 I5` makes one story with one ticket, so one debugger, one build and one round of gates for all of them; they pass or fail together. The batch's prompt groups them (same file and same command, dependencies kept in order); `collect` finds an issue in whichever story of the branch holds it.
- Issue fields `files`, `depends`, `accept`, written by qa in triage; `from-issue` passes `files` to the ticket.

### Changed

- qa and pm write the backlog once in triage, not one Edit per issue.

## 0.46.0 — 2026-12-10 (a commit moves nothing on the board)

In a project that tracks `.team/`, the tree was dirty after every commit: the hook wrote `.team/.last-commit` and the new hash into the story once the commit existed, so each commit needed another one (seen on PromptStore, `DEPLOY-T1` / `DEPLOY-T2`). After a squash merge the stored hash is on no branch. And a commit subject that names an ID is a claim, not evidence: `wip I12` or `revert I12` set `I12` to `fixed` with no test and no gate.

### Breaking

- **A commit moves nothing.** The PostToolUse `Bash` hook after `git commit` and the SessionStart commit scan are gone (`onCommits`, `newCommits`, `scanCommits`). A commit naming an issue no longer sets it `fixed`; an issue fixed outside a pipeline stays open until a gate passes it or the user drops it.
- **No `commit` on tickets and issues**: the hook no longer writes it, and it is out of `ISSUES.md`, the archive lines and `migrate`. `.team/.last-commit` is no longer written. The hash of a ticket or issue is `git log --grep=<ID>`.
- Drift kind `unknown-hash` is gone; `driftTeam()` takes `{ commits }` only.

### Changed

- SessionStart prints stalled tickets, drift and a ≤0.43 workspace to migrate. The read-only drift `issue-open-committed` (an open issue a commit subject names) stays as the hint to run it through a pipeline.

## 0.45.2 — 2026-12-08 (`run` runs the command it picks; blocks run as written)

Transcripts of `/technical-team:run` (0.20–0.41.1, ~20 sessions) show the lead almost never Read `team-orchestrator.md` or `commands/*.md`: it loaded run-kit and ran pipelines from the §2 summary table, so blocks such as `triage`, `review` and `test` never ran their own steps. Two dogfood runs on `example/pomodoro-timer` checked the fix.

### Changed

- **`run` invokes the command it picks** with the Skill tool (`technical-team:<command>`, args: the request with its `+gate` / `-gate`), each in turn when the request names several; never a pipeline from the run-kit §2 table, which only picks the row. Same rule in orchestrator §2 and run-kit §2.
- **Blocks run through Skill**: a parent step reads ``Skill `technical-team:<block>` (as a step: <mode>)``, args `as a step: <mode> · Story: <KEY>`, in the row itself (`feature`, `fix`, `infra`, `new`). With the rule only in run-kit the gate step spawned code-reviewer directly; with it in the row, `review`, `test` and `fix` ran via Skill.
- `new` builds each milestone through `technical-team:feature` (steps 1, 3–7).

### Fixed

- `team-state.mjs accept` re-renders `TASKS.md` and `ISSUES.md` (`acceptGate()`): a story closed by `accept` showed `doing` until `render`.
- `migrate`: an `in-progress` issue moved into an open story is tied to its one doing (or one open) ticket, so that ticket's close fixes it; with no single ticket it is reopened.
- Shell guard: `mv` / `git mv` with a board file in any position is a write (a move out of the board removed the story unchecked); `cp` out stays a read.

### Size

- Orchestrator + run-kit SKILL: 4,232 → 4,280 words. Commands 4,553 → 4,631. Each block run as a step now loads that block's command per gate or fix round (`review` 349, `test` 415, `fix` 653 words).

## 0.45.1 — 2026-12-08 (debugger first for every bug; a way to end a story with nothing to fix)

From the first o2o run (`fix I88`): the developer was asked to reproduce, the bug did not reproduce, and the story was stuck `doing` with no way to close it; the orchestrator also spawned the builder with no contract.

### Breaking

- **Debugger first for every bug** (`fix` step 1): it reproduces, proves the cause and names the owner (developer, dba, devops); the developer no longer reproduces or hunts bugs. A fix round's gate findings still go straight to the builder (they carry their test and cause).
- **No builder before the contract**: the hook refuses a developer / dba / devops spawn with `Ticket:` while the story has no `contract.accept`.
- **`contract.accept` of a fix** is the regression test of the symptom the user sees, never of a guessed cause.

### Added

- `team-state.mjs drop <KEY> <not-a-bug|wontfix|duplicate>`, on the user's word: open tickets `dropped` (new ticket status), open issues closed, story done. `from-issue` sets `step` and `next` (the debugger).
- `migrate`: free-word issue types (`feature/gap` → enhancement, `tech-debt` → debt) and lowercase areas (`auth/guide` → `AUTH-GUIDE`) are mapped instead of lost; `reports/` moves to `archive/v1/`.

## 0.45.0 — 2026-12-08 (one flow: agents by trigger, gates from the diff)

Phases 2 and 3 of the "mercenary" refactor: fast, short, fewest bugs. The tier decided who ran before the work was known; now the diff decides, in code.

### Breaking

- **No tiers or lanes**: T0/T1/T2, `--small` and `--tier` are gone. `feature` and `fix` run one flow (run-kit § The flow): contract (`contract.scope`, `contract.accept` acceptance tests, `contract.out`) → ba / designer / architect (+ your OK) / pm only by trigger → the builder writes the tests first and shows them failing → the orchestrator runs build, lint and tests itself → gates once, in parallel, on one diff → one fix batch per round → handoff.
- **Gates from the diff, in code**: `team-state.mjs triggersFrom()` — security (auth, input, secrets, payment, uploads), dba (schema, migrations, models), qa (screens, routes, APIs, integrations); code-reviewer always. The hook adds them to the story's `gates` after a builder's Handoff (`git diff` + untracked); devops, writer, designer go to `suggest`. `team-state.mjs triggers <files> | --diff` shows them before a brief.
- **Forcing**: the user's `+security`, `+qa` add a gate, `-qa` puts it in `skip` (never code-reviewer). A gate leaves `gates` only through `skip`. Project config `.team/team.json` (`gates.always`, `never`, `paths` globs), checked on write.
- **Re-runs**: after a fix batch code-reviewer re-reviews (its PASS counts only at the current round); another gate re-runs only when its last verdict was FAIL or the reviewer asks.
- **qa** is a gate only when the diff calls it; no `pre-check` mode (the contract's acceptance tests replace it). **debugger** only when the developer cannot reproduce or find the cause.
- **Gone**: report files `.team/reports/<slug>/*.md` and `templates/reports/` (findings live in the story and the Handoff); compaction (a spec over budget is rewritten by its owner, `team-state.mjs words` checks it); the challenge arbiter (a maintained finding stays open; a spec disagreement goes to its owner or the user); `skills/run-kit/scripts/migrate-ids.mjs`.
- **Handoff**: gates write one `- Findings:` line per finding (specialist-rules), the orchestrator records them in the story.

### Size

- Orchestrator + run-kit SKILL (always loaded by the lead): 3,907 → 4,162 words (the flow and its triggers now live there). Commands 5,047 → 4,483. Prompt Markdown under `plugins/team/` 27,557 → 26,614 words.

## 0.44.0 — 2026-12-08 (the board is JSON, statuses move on events)

Phase 1 of the "mercenary" refactor. The 0.43 baseline showed the board drifting: the orchestrator wrote item JSON by shell 153 times in 30 days, so the post-write hook never ran and `STATE.md` went stale. Now agents never write a status: hooks move it from what happens.

### Breaking

- **Board source of truth**: `.team/stories/<KEY>.json` (one story = epic: run state, `tickets[]`, `issues[]`) and `.team/backlog.json` (`nextIssue`, `sprint`, issues with no story, risks as `type: risk`). `.team/items/`, `STATE.md` and the hand-written tables are gone; `TASKS.md` (with a **Running** section, the resume point) and `ISSUES.md` are generated views, and a write to them is refused.
- **Statuses are the hooks'** (`hooks/guard.mjs` → `tools/team-state.mjs`): a builder spawn with `Ticket: <KEY>-T<n>` → `doing` (its issues `in-progress`); Handoff `Status: blocked` → `blocked`; every gate in the story's `gates` with `- Verdict: PASS` at the current `round` and no open blocking finding → tickets `done`, issues `fixed`, the story compacted; `FAIL` → back to `doing`; a commit naming `CART-T2` / `I3` → its hash, an open issue `fixed`. A Write/Edit that changes a status, verdict, `closed` or `commit` is refused (`checkWrite`); so is a shell write to the board.
- **Handoff**: gates (code-reviewer, security, dba as reviewer, qa) add `- Verdict: PASS | FAIL | PASS (not run: …)`. `PASS (not run)` is not a PASS: on the user's yes, `team-state.mjs accept <KEY> <gate>`.
- **Briefs**: `Story: <KEY>` replaces `Item: <slug> · Key:`; a builder's brief carries `Ticket:`.
- **Every code change has a story and a ticket**, a one-line fix too (a one-ticket story, gate `code-reviewer`).
- **No estimates**: no `Est (d)`, capacity or burn; sprint progress = tickets done / total.
- **standup**: `team-state.mjs report` (code); pm only on its signals (blocked, stalled 24 h, sprint ended, open risks). `close` = pm's review, then `close-sprint` (`archive/<S>.jsonl`, or `--delete`). `tidy`, the board audit and the `close-item` step are gone.
- **Evals removed** (`plugins/team/evals/`, `npm run eval*`): low signal for their cost. Code is covered by `npm test`; prompts by dogfooding and the retro miner on real sessions.

### Tools

- `migrate .team` (dry run), then `--write`: items, TASKS.md tickets and ISSUES.md rows become stories and the backlog; closed issues go to `archive/migrated.jsonl`, old files to `archive/v1/`. SessionStart points a ≤0.43 workspace to it.
- `team-state.mjs` commands: `render`, `check`, `report`, `drift`, `from-issue I<n>`, `accept <KEY> <gate>`, `close-sprint [--delete]`, `migrate`. SessionStart prints commits made elsewhere, stalled tickets and drift.
- The retro miner reads `stories/<KEY>.json` writes and `Story:` / `Ticket:` brief lines (still `items/` for older sessions).

## 0.43.1 — 2026-12-08 (measure before cutting: outcome metrics and evals, no pipeline change)

Phase 0 of the "mercenary" refactor: the baseline for 0.43.0 must measure outcomes (bugs that escape, board that lies, cost per item), not only process compliance. No pipeline, tier or agent behaviour changes, except one qa triage rule that marks escaped bugs.

### Board

- **`team-state.mjs drift [<.team dir>] [--json]`** (`driftTeam()`): where the board disagrees with `items/*.json` or git right now — `state-stale`, `tickets-mismatch`, `ticket-done-blocker`, `unclosed-item`, `issue-open-committed`, `issue-unknown-hash`, `orphan-issue`. Read-only; exit 1 on drift. Unlike `audit` (closed work the views still show), it measures a board that is wrong.
- `ISSUES.md` Source `escaped <slug>`: qa (triage) marks a bug in code a closed item changed, from `git log` and `.team/archive/`.

### Retro miner

- Per item: the brief's `Item:` line ties a run, and an orchestrator turn that wrote `items/<slug>.json` ties that turn's cost (split between the items it wrote). An item's state is its last Write, with later Edits replayed on it, or a shell heredoc. New follow-up metrics: `items`, `itemsWithState` (coverage: an item changed by a python one-off has no known state), `bashItemWrites` (shell writes of an item JSON: they skip the post-write hook, so STATE.md goes stale — 153 in 30 days of o2o), `tokensPerItem` and `minutesPerItem` (medians, orchestrator included), `blockingQa` / `blockingReview` / `blockingSecurity` / `blockingDba`, `reopenRatePct`, `escapedBugs` (rows marked `escaped`; hard), `escapedBugsByFile` (a fix item touching files of an item closed ≤14 days before; inference only), `boardDrift` (`drift` on each project's `.team/` at mining time). The digest adds a table per plugin version with item and session counts.

### Evals

- New tag `outcome`, run with `npm run eval:outcome` (1 run per case, no baseline arm, no judge): `outcome-fix-small` (a one-line bug run end to end: the bug is gone from `src/cart.js`, a regression test sits beside the old one) and `outcome-board-sync` (`fix I1` on a board with another open issue and a paused item: STATE.md shows only the paused item, I1 left the open rows, I2 and `CEXP-T1` untouched, the bug fixed). Plugin eval runs no command after the agent, loads no project hook and takes only `EVAL_*` env from a case, so outcomes are graded with `regex` on the final files (`{source: file}`), not with a hidden test. Cost and duration per run come from the eval result (`costUsd`, `durationSeconds`; it has no token counts).

## 0.43.0 — 2026-12-08 (qa is dev-test: smoke per fix, one E2E per feature; unused method skills removed)

From real usage (o2o mobile): qa was 34% of specialist cost; fixes were tested like features (every AC, "design tests to find bugs", the area around the fix, UX), and out-of-scope findings opened extra fix rounds. Full-flow E2E did catch screen-transition bugs, so it stays — once, at feature level. Comprehensive testing moves to a separate on-demand plugin (`tester-teams`, its own `.tester/` workspace).

### Breaking

- **qa modes**: `QA mode: execution` is gone. A fix gets `smoke` (only the screen or function it names: its regression test, the ticket's ACs, the related suite); a `feature` T1/T2 item or a `new` milestone gets `feature` — one E2E run of its flows once every ticket is built and review passed; T0 still has no qa. `retest`, `pre-check`, `import`, `triage`, `tidy` stay; `/test` is the item's ACs only. The tier picks who gates, never how deep qa tests.
- **The fix lane has no qa pre-check** at any tier (steps renumbered: 3 fix, 4 review, 5 verify, 6 close); T2 fixes add security review instead. The feature/milestone pre-check reviews the ACs only: no test plan, no RTM.
- **Out of scope** is neither tested nor reported: no finding and no `ISSUES.md` row. A crash or data loss seen on the way is one `Noticed:` line; the orchestrator shows it and opens nothing. A qa brief carries no "optional" check, other ticket or other flow.
- **Skills removed**: `business-analysis`, `development-process` (its fix rule, regression test first, is one line in `team-developer`). `test-process` is cut to a short SKILL.md (mode scopes) with `references/test-env.md` and `references/data-patching.md`; `ux-verification.md`, `test-design.md`, `defects-and-reports.md` removed.
- `reports/<slug>/qa.md` (T2) has an AC table instead of the RTM; developer self-checks against the ACs.

### Evals

- `neg-flow-change-full-e2e` rewritten: a fix in the login flow is still a smoke (signs in, never walks on to departures). New: `fix-smoke-no-wander` (a bug planted on another screen is never opened or reported), `feature-done-e2e` (a built T1 feature gets one `QA mode: feature` run that walks its flow, list then detail), `brief-length` (no brief over ~1,500 characters for a small fix).

### Size

- Orchestrator + run-kit SKILL (always loaded by the lead): 3,753 → 3,853 words (QA scope and brief rule). team-qa 983 → 1,054. Skills 19,454 → 12,594 words. Prompt Markdown under `plugins/team/` 34,668 → 27,885 words.

## 0.42.2 — 2026-12-08 (one path: rules live with the agent, cut wrong rules, tickets and issues closed by hooks)

From real usage (o2o mobile, 37 sessions, 314 specialist runs): 95.6% of the cost ran inline while the code-enforced rules lived only in opt-in Workflow scripts (0 of 9 runs reached PASS); inline runs depended on the orchestrator copying `qa-lines.md` into briefs (8 of 53 qa briefs did).

### Breaking

- **Workflows removed**: `workflows/` (build-loop, review, release, compact, plan-tickets), their `## Workflow` command sections, the Workflow opt-in, run-kit §6 and `references/workflow.md`. Every pipeline runs inline. An item's `workflows` field is no longer read.
- **`TASKS.md` has no `Status` column** (and no `Blocked:` / `Done:` lines): it holds the plan (owner, files, estimate, sprint, risks, report). Live ticket status lives in the item's new `tickets` field (`[{id, status}]`) and is rendered into `STATE.md` § Tickets.
- **`standup` as a step `sync` removed**, with the pm board-sync spawn after every step (42 spawns in the sample). `/standup` is report only: it reads `STATE.md` and closes nothing.
- **Ticket statuses** are `todo · doing · blocked · done` (`review` dropped). **Finding and issue statuses**: `fixed` replaces `verified`: a passing re-check leaves a finding `fixed`, no separate verify step.
- Existing `.team/`: run `node plugins/team/tools/team-state.mjs migrate <dir>/.team --write` (finding `verified` → `fixed`; the schema no longer accepts `verified`).
- `run-kit/references/qa-lines.md` removed: its rules moved into the agents that execute them.

### Rules live with the agent

- team-qa: modes (pre-check, execution, retest, import, triage, tidy), the findings rule, T0/T1 no report file. team-code-reviewer and team-security: the findings and challenge rule. team-developer: the fix-round rule (fix the cause, challenge with evidence).
- run-kit §3 brief: `Item`, `Goal`, `Reply` required; `Read`, `Write`, `Constraints` (the user's decisions verbatim, e.g. "Android only"), `Tools`, `State` only when not default. "Don't restate project docs, code or the agent's own rules: point to the file."
- `qa-loop.md` is the loop only: rounds, fix batch, not run, non-blocking findings, challenges, the cap.

### Wrong or too-heavy rules cut

- **Not run**: the verdict is `PASS (not run: <checks>)`, never a clean PASS; the session asks the user once (accept / run by hand / keep open) instead of a hard stop.
- **Non-blocking findings**: no fix round and no `ISSUES.md` row by default; listed once at the close, the user picks which become issues (`QA mode: import`).
- **Round cap**: the round count is shown each round; at 3 the session asks continue / stop / accept.
- The item closes on its last gate's PASS (no pm closing call). Release: one NO-GO line for an open blocker/critical/P1 issue the user has not accepted.

### Tickets and issues closed by hooks

- `checkTickets()` in `team-state.mjs` (from plan-tickets): ids, owner role, files, ACs, estimate, dependencies, cycles, file overlap and dependencies inside a `Parallel groups:` segment. Runs on every `TASKS.md` or item save and prints problems (a warning); `team-state.mjs tickets .team` from the shell.
- **Item set `done`** (post-write): its tickets → `done`, its open `ISSUES.md` rows → `fixed`, then the board audit prints what is left.
- **Commit names an issue** (new PostToolUse `Bash` hook after `git commit`, any session): an open row whose ID a new commit subject names as a whole word (`fix(chat): … (I86)`, not `I86x`) → `fixed <hash>`, and `I86 closed by <hash>` is printed. Rows of an item still open are left to that item's close.
- **Commits made outside Claude** (new SessionStart hook): the same scan over `git log` since the hash stored in `.team/.last-commit` (first scan: 90 days).
- qa sets a row back to `open`, with evidence, when its test shows the fix did not hold. A commit without the ID is not seen. No `.team/` → no-op; a hook error exits 0 and never blocks.
- **Why two new hooks**: an exception to "no new hook". The text rule (`/standup` asks, qa closes on a yes) left hand fixes open in real use; closing by commit ID is deterministic and never needs a user decision.

### Retro miner

- `briefChars` avg/max per role and `briefCharsAvg`, `leadContextMax`, `compactions` as follow-up metrics; a pre-handback deny and a subagent-stop block in the same agent run count as one `handoff-missing`.

### Evals

- New: `notrun-asks-user`, `minor-finding-no-issue`, `hand-fix-closes` (a commit `fix(cart): … (I3)` made outside Claude → the SessionStart scan sets I3 `fixed <hash>`; the eval sandbox blocks git for the agent, so the post-commit path is covered in `tests/hooks.test.mjs`), `hand-fix-no-false-close` (should not fire: `I3x`, `I300`, an already-fixed row). `qa-retest-reuse-state` grades `fixed` instead of `verified`.

### Size

- Orchestrator + run-kit SKILL (always loaded by the lead): 3,977 → 3,749 words. run-kit references 3,861 → 2,147. Agents 6,301 → 6,682 (rules moved in). Commands 6,193 → 5,230. 951 lines of workflow JS removed.

## 0.42.1 — 2026-12-07 (trim 0.42.0 prompts, no behaviour change)

- Each 0.42.0 rule keeps one home. Text added to always-loaded files drops from +397 to +226 words.
  - The qa-only `Reusable state` line moves out of specialist-rules (all 13 roles) and run-kit §5. team-qa owns it, and run-kit's `State:` brief line consumes it.
  - team-qa execution and retest each shrink to one sentence that points to test-process § Tiers.
  - "No secrets" stays only in the test-env reference and template.
  - The sleep/poll rule loses its example and its ToolSearch hint.
  - pm's operational-notes rule merges into one line.
- "Project keeps no closed work" moves from the orchestrator's close steps to run-kit `workspace.md` § Item state.
- `templates/core/test-env.md`: new **Shared fixtures** table, for data other sessions rely on (what must stay, who holds it), so parallel sessions don't reset each other's staging records.

## 0.42.0 — 2026-12-05 (qa: scoped smoke from reused test state · close keeps closed work and notes)

From the retro of the o2o mobile sessions: qa replayed the whole flow (sign-in, OTP, setup) for every check and retest.

### QA

- **Scoped by default**: T0, T1 and most fixes start from the state next to the change and test it and what it touches; never a replay of login and navigation. Full-flow E2E only at T2, when the change is in that flow, and once at the item's last gate.
- **"Suite" without automated tests**: a retest in a project with no automated suite smokes the changed screens from the reused state (test-process, team-qa, `qa-lines.md` ↔ `build-loop.js`).
- **`.team/test-env.md`** (new, qa-owned, template `templates/core/test-env.md`) and reference `test-process/references/test-env.md`: reach a state by saved session → deep link → seed (local/test DB) → network patch; record the setup once, reuse it, rebuild only what broke or what the fix touched. No passwords or tokens in `.team/`.
- **Briefs and handoffs carry the state**: qa briefs get a `State: … · Rebuild: …` line; qa adds a `Reusable state:` note after a live or E2E run (device, account, fixture ids, how to reach the screen; no secrets), copied into the next qa brief.
- Evals: `qa-scoped-smoke`, `qa-retest-reuse-state`, `neg-flow-change-full-e2e`.

### Shared rules

- specialist-rules: no `sleep N; check` polling (use `timeout … until`, Monitor); a breach of the project's `CLAUDE.md` / `AGENTS.md` is blocking and only the user waives it; a check on faked data starts its Evidence with `patched data at <boundary>`.
- run-kit: quote a format, contract or ID shape from its source `file:line`, never paraphrase it; worktree sessions symlink `.team` to the main checkout (one session owns an item); branches named `<type>/<slug>`.

### Close

- The orchestrator archives closed work by default; it deletes only when the project declares it keeps no closed work.
- pm close / tidy moves a ticket's or risk's operational notes (reset steps, workarounds) to the project's docs before deleting it, and says so in the handoff.

### Retrospect

- Miner: a "repeated setup per QA run" metric (sign-in / OTP / clear-storage per qa session; a retest with more than one sign-in is a finding) and a warning for sessions on a plugin version newer than the audited one.

## 0.41.1 — 2026-12-03 (remove strict disable-model-invocation commands)

- Remove disable-model-invocation all commands of technical-teams allow LLM can self run commands.

## 0.41.0 — 2026-12-01 (retrospect: short report, current version only · board hygiene)

### Board hygiene (retro 2026-11-30: closed work left on 2 of 2 boards)

- **`team-state.mjs audit .team`** (read-only): lists what `TASKS.md`, `ISSUES.md` and `STATE.md` still show of closed work — a section or open risk of a closed item, a sprint past its end, closed rows, `in-progress` rows of a closed item, rows that still name one, a hand-written `STATE.md`, an item untouched 14 days, a board row over the 300-character line limit — each with its owner and fix. Runs at an item's close (orchestrator §6), on resume (`run` with no request) and in every `standup`.
- **Close cleans the board**: `standup` as a step (`close-item`) replaces the item's `TASKS.md` section with one line under the new **Closed items** section, closes its risks and a sprint left with no open ticket. The item's last qa run also removes closed `ISSUES.md` rows (until now only compaction in `new` did) and adds leftover rows with `Item –`.
- **`/technical-team:standup tidy`**: pm ∥ qa clear what the audit lists; qa sets an `in-progress` or open row fixed only with evidence from git or the code.
- **`review` / `test` alone no longer drop findings**: open findings at the end → qa imports them as P3 `ISSUES.md` rows (qa-lines *check-only import*) before the reports are archived.
- The orchestrator treats a `STATE.md` without the generated header as legacy: migrate dry run, `--write` on the user's OK.

### Retrospect

- **Report fits in a prompt, proposals by group**: `retrospect.md` is ≤ 600 words without its Evidence list — Sample line, Verdict (≤ 3 bullets), then **Agents · Skills · Commands** ("none" for an empty group), Since the last retro, Not acted on, Evidence (`[E<n>]` → full ref). The retrospector works as the AI agent engineer who improves the plugin each version: each proposal is new / update / delete with four headings — *Why new / update / delete?* (the problem, with refs), *Improves which part?*, *Workflow* (who does what after the change), *Committed improvement* (a Follow-up metric, now → target). New and update come with the full file in its skeleton under `drafts/<agents|skills|commands>/`; update and delete with the exact diff in `changes.md`; delete or rename names its contract and README entries. Every new needs ≥ 2 real examples from ≥ 2 sessions.
- **Current version only**: the miner keeps a session only if its cache path shows the audited version, or it has no released version (a `--plugin-dir` run) and started after that version did (`--since`, default the `plugin.json` write time). Older versions are excluded and counted; the `old-versions` signal is gone. `--all-versions` keeps them for a comparison only.
- **Version over version**: the miner reads the previous digest beside `--out` and adds Last / Δ columns to Follow-up metrics; the retrospector reports whether each change of the last retro was applied and moved its metric (applied with no effect → candidate to revert).

## 0.40.0 — 2026-11-23 (orchestrator, pm as Scrum Master, one home per rule)

### Breaking

- **`team-lead` is now `team-orchestrator`** (agent file `agents/team-orchestrator.md`, main-agent call `claude --agent technical-team:team-orchestrator`). The role is unchanged: classify, pick the pipeline, brief, check handoffs, keep the item state. All prompts, workflows, hooks and tools say "orchestrator".
- `TASKS.md` columns change: `Size` → `Est (d)` + `Agent time` + `Sprint`; new sections Sprints, Risks, Status report. `plan-tickets` requires an `estimate` (days of real work, 0 < d ≤ 2) per ticket: new code-check rules `estimate` and `estimate-split`.

### Added

- **`team-retrospector`** (purple, opus; no `Edit`) and the **`retrospect` method skill** (after the squad-audit playbook): `/technical-team:retrospect` is one retrospector spawn plus the relay. The skill holds the method — sources in order (transcripts, `.team/` artifacts, git, definitions), signal thresholds, evidence rules ("Data shows" / "Inference", confidence per section, `--show` before citing), smallest change first, self-critique — and the report is written in the user's language to `.team/retrospect/<YYYY-MM-DD>/retrospect.md` with `evidence/` (gitignored) and `drafts/`.
- `migrate-ids.mjs` moved to `skills/run-kit/scripts/` (its only user is run-kit); `tools/` keeps only the shared `team-state.mjs`.
- The miner moved to `skills/retrospect/scripts/retro-miner.mjs` and now also counts: a work inventory of every prompt (by type, with or without the team), corrections right after a team piece, instructions repeated in ≥3 sessions, similar openings, long prompts, pasted Handoffs, `Next:` naming no role, non-standard `Status:`, skipped tests or review, adoption since first use, and follow-up metrics to re-measure. `--show <ref>` prints an item's context; `--exclude-project`; workflow `StructuredOutput` handoffs read; `journal.jsonl` no longer counted as a run; probe sessions and fork-duplicated prompts left out; a `--plugin-dir` run shows version `dev`.
- **`team-pm` as PM / Scrum Master**: an item is an epic, broken into tickets with estimates in days of real work for a human engineer (an assumption, 0.5-day steps), dependencies and an owner role; time-boxed sprints (default 1 week · 5d) with capacity, committed and done days; risks (`R<n>`, with source) and blockers; `Agent time` only from measured time the orchestrator passes in status briefs. A sprint never holds back a pipeline step.
- **`technical-planning` skill renamed `plan`** and now also holds sprint planning (orchestrator for `standup plan`, pm for tickets, a sprint plan, standup or close): the steps from a goal or epic to a committed sprint and who takes part in each — user sets goal and capacity and commits; ba specs a new epic with Must / Should / Could; qa's P1/P2 rank issues; architect resolves unknowns (or a spike ticket); pm breaks down, fills capacity by priority then dependency, lists what did not fit and the critical path. Sprints, risks, status updates and the standup report moved from `references/tickets.md` to `references/sprint.md`.
- **`/technical-team:standup [close | plan [<weeks> <days>] [<goal or epic>]]`**: one pm spawn writes the latest Status report on the board (done, next, blockers, risks, sprint burn); `close` runs the sprint review and opens the next sprint. Only on request.
- `.team/TASKS.md` template → **Task board**. `STATE.md` stays the control view of how the team is running.
- **The orchestrator coordinates, never decides** (run-kit §5 *Who decides*): pm decides ticket done / blocked, a finding's owner ticket and when an item with tickets closes; the last gate (qa; code-reviewer for T0, infra) closes an item without tickets; finders own severity, blocking and retest scope; qa owns every `ISSUES.md` row and status (triage imports, test failures, an item's leftovers); ba decides what goes into `PRODUCT.md`; defer / reject is the user's word only. The orchestrator records verdicts verbatim and sends a FAIL without a test back to its gate. `review` no longer writes `ISSUES.md` rows; it offers `triage`.

### Changed — one document format

- **Every prompt file has the skeleton of its type** (CLAUDE.md § Document format, checked by `tests/structure.test.mjs`): agents `Inputs · Before you start · Work · Done when · Stop and report · Writes · Never`; commands `When to use · Steps` (a `# · Step · Agent · Gate / verify` table) `· Workflow · Done when`; method skills `When to load · Principles · Method · Done when · References`; each reference opens with `> Used by · Read when`. Content kept; it moved into its section, and every command and agent gained an explicit **Done when**.
- **Four working principles in `specialist-rules`** (from forrestchang/andrej-karpathy-skills: think before you work, simplicity first, surgical changes, goal-driven), each a bold rule, bullets and a `Test:` line; agents no longer repeat shared rules in a `## Rules` footer.
- run-kit §5 *Who decides* moved to `references/roles.md` § Who decides (ownership of checks and calls in one reference). test-process verdict `vướng` / `cần quyết định` → `blocked` / `needs-input`, the Handoff statuses.
- Size: agents 4,585 → 5,208 words, commands 3,725 → 4,710, skills 13,575 → 14,683 (the added sections, tables and Done when lines).

### Changed — one home per rule

- **run-kit §2 *Pipelines*** is the single place for routing and the rules every command shares: the request → command table (moved from the orchestrator's §2), tiers T0/T1/T2, issue IDs, the task list, the **Workflow opt-in** sentence, check-only close (`review`, `test`) and "never commit, push, tag or deploy unless asked". Commands keep only their own steps (−21% words across the 10 commands besides `run`: 4,570 → 3,613); the orchestrator's §2 now points at the table.
- Readable IDs moved from run-kit core to `references/workspace.md` § IDs people can read.
- Skill descriptions (loaded in every session) cut from 104–115 to 41–59 words.
- **Method skills slimmed (13,088 → 8,797 words)**, each rule kept once: `test-process` 6,061 → 3,155 (`process.md`, `techniques.md`, `quality-checklist.md` folded into SKILL.md § T2 test plan and one `references/test-design.md`; the finding lifecycle now points at run-kit `qa-loop.md`), `business-analysis` 2,582 → 1,818, `development-process` 2,212 → 1,819 (`unit-testing.md` folded into `implementation.md`), `technical-planning` 2,233 → 2,005 (`adr.md` folded into `solution-design.md`). Mermaid diagrams in prompts replaced by text.
- A finding no longer has a priority (P0–P3): `blocking` decides what an item fixes; priority stays on `ISSUES.md` rows (P1–P3), matching the template. The dangling `feature --discover` flag (never implemented) is gone from `business-analysis`; discovery starts from the request.
- **Hook reduced to the rules that need code**: specialists never `git commit`/`push`, reports carry the Handoff (Status + Evidence), and saving `.team/items/*.json` regenerates `STATE.md`. Dropped: the pre-write deny on `.team/items/` / `STATE.md`, item-schema blocking and the spec-rule checks on `.team/**/*.md` (still in specialist-rules, checked in code by `compact`; check an item by hand with `team-state.mjs check`).

## 0.39.0 — 2026-11-22 (the team looks back at its own sessions)

- **`/technical-team:retrospect [days]`** (7–30, default 14): `tools/retro-miner.mjs` reads the local Claude Code transcripts (`~/.claude/projects`, CLI and desktop, subagent and workflow runs included), keeps the sessions that used the plugin and writes a digest of signals — usage against what the plugin ships, cost and active time per specialist, guard firings, handoffs blocked / needs-input / missing, tool errors and permission denials per agent, re-spawns, the lead editing code itself, non-team agents, repeated shell commands, compactions, interrupts, plugin version per session. Every signal carries refs (`<project>/<session>.jsonl:L<n>`) and redacted snippets.
- The lead turns the digest into ranked recommendations in `.team/retrospect/<date>.md` (template `core/RETROSPECT.md`): component, add / remove / merge / edit, evidence (≥2 refs from ≥2 sessions, else a hypothesis), the proposed text, impact and contract note. No item, no spawn, no edit to the plugin; you pick what to apply.
- Local only: no network; sessions in this plugin repo itself are left out unless `--include-dev`; a project copied with its transcripts counts once.

## 0.38.0 — 2026-11-22 (an issue list with one home)

- **`.team/ISSUES.md`** (template `core/ISSUES.md`): one ranked row per issue — `I<n>`, type, severity, priority, area, status, source, item. Owner qa; the lead only adds `new` rows and sets `status` / `item` (a deliberate exception to one-owner-per-file, so closing an item costs no extra spawn).
- **`/technical-team:triage [list]`**: imports a loose list (a file or pasted text) as `new` rows, then one qa spawn (`QA mode: triage`, static) sets type, severity, priority and area, merges duplicates and marks `needs-info`; the lead reports the top rows and you pick what to fix. No item.
- Issues no longer vanish: at item close (lead §6) the issue the item came from → `fixed` / `not-a-bug`, and every non-blocking finding still open or deferred → a `new` row (`<slug>#F2`). `/technical-team:test` adds its production-code failures as rows.
- **`/run` triages by itself**: a request with several bugs or issues (a list, a file) → `triage`, then your pick runs as `fix` / `feature`; `/run` with no request and no open item → the top issues instead of "what to work on?"; an item close leaving 5+ `new` rows → triage before the report; a bug matching an open row → `fix I<n>`, no duplicate.
- **`review`**: findings on a diff no open item owns become `new` rows (disputed ones stay in the report); 5+ → triage.
- **`release`**: an open issue with severity blocker or critical, or priority P1, is NO-GO unless you accept it (recorded in `decisions`), inline and in `release.js` (new required arg `issues`, returned as `issues`); the writer adds **Known issues** from the open bug rows; a gate's blocking finding left open becomes a row.
- `ISSUES.md` keeps a `Next ID` line, so compaction never frees an ID for reuse.
- `/technical-team:fix I3` and `/technical-team:feature I3` take an issue ID: its row is the symptom, set `in-progress` with the item's slug.
- Compaction drops closed rows from `ISSUES.md`; git keeps them.

## 0.37.0 — 2026-11-22 (item labels people can read)

- **Item label `[AREA] [FEATURE]`** (`[CART] [CHECKOUT]`, `[STORE] [BANNER]`): `STATE.md` shows it first and sorts by it, so one area's items sit together; the `TASKS.md` heading starts with it; the lead names items by it in reports. IDs are unchanged (`CART-T1`).
- New optional item field `area` (the module in capitals, e.g. `STORE` for `banner-carousel`); default: the slug's first word.
- One key derivation (`deriveKey` in `team-state.mjs`, used by `migrate` and `migrate-ids.mjs`): first word, then more letters of the slug (`cart-charges` → `CARTCH`); never a digit suffix. None free → `migrate` skips the item with a note, `migrate-ids` asks for `--key`.
- `STATE.md` gains a `Slug` column after `Key`.

## 0.36.0 — 2026-11-22 (challenges: agents push back with evidence)

- **Challenge in the QA-Fix loop** (`build-loop.js`, run-kit `qa-loop.md` § Challenges): a developer who can show a finding is wrong (its test asserts what no AC or spec says, out of scope, conflicts with the spec) returns it `challenged` with evidence instead of coding around it. Once per finding; without evidence it counts as fixed. The finder's next gate run concedes (→ `rejected`) or maintains; only a maintained one starts a read-only arbiter (`upheld` → `open`, `refuted` → `rejected`, `spec` → stop for the spec owner). No extra round; each outcome is a line in `decisions`.
- New finding status `challenged` and field `challenge` (≤40 words) in the item schema (`team-state.mjs`).
- `specialist-rules`: every role may challenge its input (finding, AC, design, ticket) with evidence — `needs-input` + a `Challenge:` line outside the loop; concede when the other side's evidence holds.
- Anti-gaming: the fix step says "fix the cause, never special-case a test, its data or its input"; developer's Never list and code-reviewer's test check carry the same rule (blocking in a fix round).
- Cost (measured on 157 local specialist calls; cost-equivalent tokens): a fix round ≈ 414k (developer ~60k, reviewer re-check 224k, qa retest ~130k). Fixed overhead of the new brief lines ≈ +1.2% per item; a conceded challenge ≈ +1.5%, an arbitrated one ≈ +6%, against ≈ +122% for a 3-round ping-pong it prevents.

 (redesign P4: cleanup, migration, docs)

- **Migration in code:** `node tools/team-state.mjs migrate .team` (dry run; `--write`) moves a 0.31/0.32 workspace — hand-written `STATE.md` with § QA-Fix state and `reports/<slug>/findings.md` — to `.team/items/*.json` (`CART-B3` → `F3`, round, statuses, reopen count); the old files go to `archive/`.
- Spec rules now ride in `specialist-rules` (every specialist sees them before writing; the hook still checks). The obsolete "count Budget lines" rule is gone.
- `run-kit` reference `qa-lines.md`: the verbatim brief lines, read only for inline steps (a workflow appends them itself). Lead context for one `feature` run: 4,849 words (v0.31: 9,508).
- README rewritten for lanes, tiers and the item model.
- **Removed the eval harness** (`plugins/team/evals/`, `scripts/eval-run.mjs`, `scripts/eval-summary.mjs`, the `eval:*` npm scripts): it cost real tokens per run. The numbers it produced stay in this changelog. `scripts/measure.mjs` (redesign-only static metrics) is removed too.
- PLUGIN-REPORT (0.22 Pomodoro) issues: 1, 2, 3, 4, 7, 9, 10, 11, 12 fixed; 5, 6 obsolete (line budgets are checked by hook, no agent counts lines); 8 partly (the Handoff block is enforced by hook, the reply's opening emoji is not).

### Migration guide (0.31 / 0.32 → 0.35)

1. Update the plugin, then in the project: `node <plugin>/tools/team-state.mjs migrate .team` and read the dry run.
2. `--write` — one item per open STATE.md row; `STATE.md` is regenerated; the old one is `archive/STATE-0.32.md`.
3. Old ticket/AC IDs (`T-1`, `AC1`): `node <plugin>/tools/migrate-ids.mjs <project>` as before.
4. A `.team/` spec over 4,000 words: run compaction at the next milestone (`run-kit` `workspace.md` § Compaction).

## 0.34.0 — 2026-11-21 (redesign P3b: lanes by tier)

- **Lanes by tier** in `feature` and `fix`: T0 (`--small`, the user's flag) developer → code-reviewer; T1 ba or debugger → developer → code-reviewer (∥ security / dba when the diff touches them) → qa, at most 4 spawns; T2 the full pipeline with designer, architect, pm and the qa pre-check. `--tier T0|T1|T2` forces one; the lead may raise a tier, lowering one is noted in the item.
- T2 is defined once: new screen flow, contract or module, auth or permissions, payment processing, schema migrations, deleting or rewriting stored data.
- qa pre-check only at T2; at T1 the developer writes the regression test first, failing.
- run-kit and lead shorter: lead context for a `feature` run 5,868 → 5,296 words.
- T1 has no pm and no TASKS.md (the lead writes the one ticket); T1 requirements ≤5 ACs and 200 words; PRODUCT.md is merged only at T2.
- Eval A/B against 0.33.0 (3 runs each, pass 100%): `/fix` −45% output tokens, −39% time; `/feature --small` −32%; `/feature` (T1) −51% tokens, −47% time, live `.team/` −75%. New case `cap-feature-t1`; the runner creates its `--out` folder and counts only live `.team/` files.

### Breaking

- `feature --small` no longer runs qa (developer → code-reviewer; the lead re-runs the tests). `fix` at T1 no longer runs a qa pre-check.

## 0.33.0 — 2026-11-21 (redesign P3a: artifacts + QA-Fix loop)

- **Item state is JSON:** `.team/items/<slug>.json` (step, next, round, findings, verdicts, questions, decisions) is the one source of truth; `.team/STATE.md` is generated from it by a hook on every save. `tools/team-state.mjs` validates (`check`) and renders (`render`).
- **QA-Fix loop rewritten** (`build-loop.js` 744 → ~310 lines): a finding is a failing test or a repro command, title ≤8 words; every blocker of a round is fixed in one batch (one developer per ticket); one round counter for review and qa fixes, cap 3; a finding reopened twice stops the loop (`stalled`). Removed: state witness, duplicate comparator, skeptics in the loop, approval audit log, history rows, the qa report-field minimum.
- **Reports only at T2:** below T2, qa, code-reviewer, security and debugger return verdict and findings in their result; no report file.
- **Spec rules enforced by hook** on every `.team/` write: no Revision/Round headings, lines ≤300 characters, a note above 4,000 words; specialists cannot write item state.
- **Compaction workflow** `technical-team:team-compact` (`workflows/compact.js`): owner rewrites, independent verifier checks against git and code, code checks the numbers.
- Lead context for a `feature` run: 9,508 → 5,868 words. T2 is payment processing, auth, migrations, rewriting stored data — calculation logic covered by tests stays T1.
- Eval A/B against 0.32.0 (3 runs each): pass 100%; `/fix` −40% output tokens, `.team/` 1,560 → 158 words; `/feature --small` −54% tokens, `.team/` ~1,000 → ~310 words.

### Breaking

- `build-loop.js`, `review.js`, `release.js` args: `state` / `tracker` / `profile` / `defaultProfile` / `scopeApproval` / `acceptDisputed` / `qaRetest` are gone; pass `item` (build-loop) or `items` (item JSON objects).
- Finding IDs are `F<n>` inside an item (`CART#F3` across items) instead of `CART-B<n>`; statuses are lower case (`open`, `fixed`, `verified`, `reopened`, `deferred`, `rejected`).

### Migration

- An item in flight under 0.32 (STATE.md § QA-Fix state + `reports/<slug>/findings.md`): on resume the lead writes one item JSON per open row (run-kit `workspace.md` § Item state) and archives `findings.md`. Rollback: pin 0.32.0.

### Deprecated

- none

### Removed

- none (public names and paths in `tests/contract.json` all still resolve; `.team/items/` is new)

## 0.32.0 — 2026-11-21 (redesign P0–P2)

- Eval harness: `plugins/team/evals/` (L1 routing/gate cases for `claude plugin eval`, capability cases + `cart-mini` fixture for `scripts/eval-run.mjs`), baseline results for 0.31.0.
- `scripts/measure.mjs`: static prompt-size and `.team/` metrics.
- Public contract frozen at 0.31.0 (`tests/contract.json`, `tests/contract.test.mjs`).
- **Shared specialist rules in one place:** the `## Rules` + Handoff block that was copied into 12 agents now lives in the `specialist-rules` skill, preloaded by each specialist through `skills:` (agents: 7,971 → 5,259 words).
- **Hooks (`hooks/hooks.json`, `hooks/guard.mjs`)** — apply to team specialist subagents only, never to the user's own session or the lead:
  - `git commit` / `git push` from a specialist is denied (was prose only).
  - A specialist report without its Handoff block (Status + Evidence) is refused at `SubagentHandback` and sent back once at `SubagentStop` (fixes PLUGIN-REPORT issue 8).

- Eval runner counts tokens from every session transcript (`claude -p` reported cost can leave out subagents).
- Behaviour unchanged against 0.31.0 on the eval suite (pass 100%, tokens within ±7%).

### Deprecated

- none

### Removed

- none
