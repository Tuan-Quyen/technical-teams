# run-kit §4 · Workspace `.team/`

> Used by: the orchestrating session · Read when: creating or checking a `.team/` file, a story, an issue or an ID; working in a git worktree

Every file, its owner and template (`${CLAUDE_PLUGIN_ROOT}/templates/core/`). `${CLAUDE_PLUGIN_ROOT}` here is not a shell variable: it is run-kit's base directory (shown when the skill loads) without `/skills/run-kit`; substitute that path before running a command.

## Files written by hand

Three, no others: a new kind of file needs an answer to "which agent does what wrong without it?".

| File | Holds | Who writes | Lives |
|---|---|---|---|
| `work/<KEY>.md` (`STORY.md`) | Spec · Design · Screens · Decisions of one story; a part it does not need = `none` | ba · architect · designer, each its part; small settled edits: the orchestrating session (all three files, run-kit §4) | until the story is done: the hook moves it to `archive/<KEY>.md`. A small story has none |
| `ARCHITECTURE.md` | tech stack, folder tree, design pattern, conventions, commands (with the test account's name and its env var, never a secret), decisions | architect | always; changes when one of these changes |
| `DESIGN.md`, only with a UI | style, foundations, components, layout, motion, patterns, wording, accessibility, decisions | designer | always |

`work/design-options.html` (designer's three samples) is temporary: writing `DESIGN.md` sends it to `archive/`. After each write the hook names missing, unknown or empty sections, sizes and dead paths (`team-state.mjs docs`).

## The rest

| File | Kind | Who writes |
|---|---|---|
| `stories/<KEY>.json` — one story (epic): run state, `tickets[]`, its `issues[]` | source of truth | the orchestrating session (plan fields), pm (tickets, priority, sprint), qa (its issues); **statuses: the hooks** |
| `backlog.json` — `nextIssue`, `sprint`, issues with no story (escaped bugs, risks `type: risk`) | source of truth | qa (issues it assesses, triage statuses), pm (risks, priority, sprint), the orchestrating session (an issue the user picked); **statuses: the hooks** |
| `TASKS.md`, `ISSUES.md` | views, generated on every board write | nobody: a write is refused |
| `archive/<sprint>.jsonl` — one line per ticket / issue closed in that sprint | written by `close-sprint` | agents never read it, unless tracing a bug |
| `triage/` — `board.json` (batches and their run state), `index.html` (the page); git-ignored, local | written by `triage-board.mjs` | nobody by hand |
| `control/` — `events.jsonl` (every command of the control center, batch results and findings; past 4,000 lines the hub keeps the last 2,000 and what is still open), `config.json`, `server.json` (the hub's address and key), `main.json` (the chat that takes its clicks), `inbox/` (clicks not taken yet); git-ignored, local | written by `control.mjs` and `hub.mjs` | nobody by hand |
| `archive/<KEY>.md` — the spec of a done story: **what the product does now**. A later spec's `### Replaces` takes its ACs out, the last one deletes the file | moved and trimmed by the hook | the orchestrating session, only to correct an AC a story without a file changed |
| `archive/dropped/<KEY>.md` — the file of a story dropped with nothing built; it replaces nothing | moved by the hook | nobody |
| `team.json` — the project's gates: `{"gates": {"always": ["qa"], "never": ["dba"], "paths": {"security": ["src/legacy/**"]}}}` (code-reviewer always runs) | config, checked on write | the user (or on their word) |

Write the board with Write or Edit only. A shell write (`>`, heredoc, `sed -i`, python, `node -e`) to `stories/`, `backlog.json` or a view is refused: it would skip the checks. The CLI is the way round: `node ${CLAUDE_PLUGIN_ROOT}/tools/team-state.mjs <cmd> .team`.

## Statuses move on events, never by hand

| Event | Move | Hook |
|---|---|---|
| spawn of developer / dba / devops with `Ticket: <KEY>-T<n>` in the brief | ticket → `doing`, its issues → `in-progress` | PreToolUse Agent |
| builder Handoff `Status: blocked` | `doing` → `blocked` | SubagentStop |
| builder Handoff `Status: done` | ticket built (stays `doing`); after a FAIL at this `round`: `round` + 1, once per batch; the diff's gates join `gates` (minus `skip`), devops / writer / designer go to `suggest`; files this builder changed that no ticket of the story lists → the ticket's `outside` (tests and docs left out); new folders the tree in `ARCHITECTURE.md` does not show → the story's `folders` | SubagentStop |
| gate Handoff `- Verdict: FAIL` (brief has `Story: <KEY>`) | the story's verdict; built tickets owning an open blocking finding → rebuild; a `done` one → `doing` | SubagentStop |
| every gate in `gates` with `PASS` as its last verdict (code-reviewer's at the story's `round`), no open blocking finding | built tickets → `done`, their issues → `fixed`; all done → story compacted | SubagentStop |

- A write that changes a ticket, story or issue `status`, `verdicts`, `round`, `closed` or `built` is refused, and so is a new blocking finding without `file:line` and `detail`, and a new ticket that is not `todo`. Issues: qa may set `new`, `open`, `needs-info`, `duplicate`, `not-a-bug`, `wontfix` (not on one `in-progress`).
- `Verdict: PASS (not run: …)` → `verdicts.<gate>` `{v: "NOT-RUN", checks}`: not a PASS, an older FAIL is gone, the story stays open. Ask the user; on their yes, `team-state.mjs accept <KEY> <gate>`.
- Story `status` is derived from its tickets (any blocked → blocked, all done → done, any started → doing).
- After a `git merge`, `git pull` or `gh pr merge`, and in `report`: the stories built but not closed, each with why.
- SessionStart prints: stories only a check not run keeps open, `doing` tickets whose story is untouched 24 h (stalled), drift (a view edited by hand, a status that disagrees with its tickets, a done ticket with an open blocker, a ticket still `doing` after its review and every gate passed because its builder never handed back `done` (also told after any board write), a duplicate or reused issue ID, an open issue a commit names: it stays open until a gate passes it), and a ≤0.43 workspace to migrate.

## Story

`.team/stories/<KEY>.json`, one owning session (§ Worktree sessions). Every builder ticket of the story is in it; a one-step job still has one ticket.

```json
{ "v": 2, "key": "CART", "slug": "fix-discount", "title": "Fix full discount total", "status": "doing",
  "step": "review", "next": "Fix F1 in CART-T1", "round": 1, "gates": ["code-reviewer", "qa"],
  "verdicts": { "qa": { "v": "FAIL", "round": 0 } },
  "findings": [{ "id": "F1", "title": "Full discount adds one cent", "by": "qa", "severity": "major", "blocking": true,
    "status": "open", "file": "src/cart.js:42", "test": "test/cart.test.js::100% off is 0", "detail": "100% off rounds up: total is 0.01, not 0", "owner": "CART-T1" }],
  "tickets": [{ "id": "CART-T1", "title": "Round the discount", "owner": "developer", "status": "doing", "files": ["src/cart.js"] }],
  "issues": [{ "id": "I3", "title": "Full discount adds a cent", "type": "bug", "status": "in-progress", "ticket": "CART-T1" }],
  "questions": [], "decisions": [], "notes": [] }
```

- The orchestrating session writes `contract` (`scope` ≤40 words, `accept` the acceptance tests, `out` at least one line), `slug` (branch), `pipeline`, `step`, `next` (≤30 words), `gates` (every gate this story needs, set before the first gate runs: an early PASS of a partial list closes it; default `code-reviewer`; the diff adds more, and a gate leaves only through `skip`, the user's `-<gate>`), `suggest` (clear an agent once it ran), `findings`, `questions` `{q, options}`, `decisions` `{date, by, text}` (`skip: "design-options"` on the user's word to build a new UI without samples: holds for every story on the board), `notes` (≤5).
- Optional: `area` (module in capitals, `STORE`; the views show `[AREA] KEY`); on a ticket `desc` (≤25 words), `priority`, `sprint`, `files`, `depends`, `acs`, `group`; on a finding `detail` (≤40 words), `file` (`path:line`), `reopened`, `challenge`.
- `title` ≤8 words / 60 characters everywhere. A blocking finding needs `file`, `test` (a failing test `path::name`, a repro command or the call path), `detail` (the scenario) and `owner` (its ticket).
- Before a builder spawn the ticket exists (`todo`), and the brief carries `Story: <KEY>` and `Ticket: <KEY>-T<n>`; a gate's brief carries `Story: <KEY>`.
- Done → the hook drops the run state (fixed `findings`, `round`, `step`, `next`, `verdicts`, …) and adds `closed`. The story stays on `TASKS.md` until the sprint closes. Its `work/<KEY>.md` goes to `archive/`; the CLI does the same on `accept`, `drop` and `close-sprint`.

## Issues and the backlog

**The bar.** The app has to need it. An issue is created only when the user asked for it (`source: user…`), or when all four hold:

1. **Seen** — it happened: a failing test, a command's output, steps someone did (`seen`, ≤25 words). Read or inferred in the code is not seen.
2. **Hurts** — someone who uses the app as intended, today, gets a wrong result, loses data, is stopped or is exposed (`hurts`, ≤25 words: who, doing what). Not "past 5,000 rows", "may mislead a maintainer", "the rule says".
3. **Needed** — the app still has that feature, and nobody accepted or closed this before (a `## Decisions` line, `contract.out`, a `wontfix`).
4. **Worth it** — the fix is smaller than the harm: no new layer, option, dependency or guard for a case nobody met.

Below the bar → no issue, no ticket: one line in the report with the number it failed. In doubt → below. A hole in security or a loss of data that could not be tried → ask the user, never drop it silently. Debt, enhancements and trivial ones are the user's to ask for. A `check` needs `hurts` only. The hook refuses a new issue without these fields; 3 and 4 are yours to judge.

- IDs `I<n>`, project-wide, never reused: take `nextIssue` from `backlog.json` and raise it in the same write.
- An issue lives in the story that fixes it (`ticket` = its ticket), else in `backlog.json`. A bug in code a closed story changed: `escaped: <KEY>` (the retro counts escaped bugs).
- Fix a backlog issue: `team-state.mjs from-issue I3 .team` → story `I3` with ticket `I3-T1`, `next` = the intake (from the issue's `accept` and `files`). Issues that change the same file: `from-issue I3 I5 .team` → one story `I3`, one ticket, one round of gates; they close together. An issue of an open story: add a ticket to that story and set the issue's `ticket`.
- Triage fills `desc`, `files`, `accept` (≤25 words) and `depends` (issue IDs to merge first); `from-issue` passes `files` to the ticket.
- Type `check` = nothing to build (a live check, an audit): it never becomes a story (`from-issue` refuses); qa runs it; it closes as `verified` once all of its `accept` was looked at. `needs` (≤25 words) = what must be up before an issue can be worked on: app, sign-in, device.
- Risks are issues with `type: risk` in `backlog.json`, written by pm; one that no longer applies → `wontfix`.

## Sprint

`backlog.json` `sprint: {current, next}`, each `{id: S<n>, goal, start, end}`; a ticket in it has `sprint: S<n>`. Progress = tickets done / tickets in the sprint; no estimates. Close: `team-state.mjs close-sprint .team` writes the done stories' tickets and issues and the closed backlog issues to `archive/<S>.jsonl`, deletes them, and makes `next` current (`--delete`: no archive, for a project that deletes closed work).

## Commands

`node ${CLAUDE_PLUGIN_ROOT}/tools/team-state.mjs <cmd> [.team]`: `report` (standup: done, doing, blocked, stalled, built but not closed, sprint progress, signals; `--json`) · `check` (schema and plan rules: files, dependencies, cycles, overlap in a parallel group, ACs in no ticket) · `drift` · `from-issue I<n>…` · `accept <KEY> <gate>` · `drop <KEY> <not-a-bug|wontfix|duplicate|verified>` (the user's call that there is nothing to fix: open tickets `dropped`, issues closed, story done) · `settle <KEY>` (a story with some tickets dropped: its spec, cut to what was built, goes to `archive/`) · `close-sprint [--delete]` · `merge-backlog` (in a git merge that stopped: `backlog.json` by issue ID, the views rendered, staged) · `docs` (the hand-written files: sections, sizes, dead paths) · `render` · `triggers <files> | --diff` (the gates and agents files call for) · `migrate` (a ≤0.43 workspace: `items/`, `STATE.md`, TASKS/ISSUES tables → stories and backlog; dry run, then `--write` on the user's OK; old files kept in `archive/v1/`).

Evidence (test output, repro steps, round details) lives in handoffs and test files, never in a `.team/` document.

## Worktree sessions

- `.team/` untracked (gitignored) → link it, never copy back and forth: `ln -s <main checkout>/.team <worktree>/.team` before the first brief; briefs name `.team/` paths through the link. Writes through the link refused → use the worktree's own `.team/` and give the user the exact `cp` back at the close. `.team/` tracked → the worktree's copy rides on its branch.
- One story, one owning session: only the session that opened `stories/<KEY>.json` writes it; another session reads it and works on its own story.
- Branch name `<type>/<slug>` (`feat/`, `fix/`, `docs/`, `chore/`), the story's slug.

## Spec rules

In `specialist-rules` (preloaded into every specialist). Feedback during the loop is a finding in the story, not a spec edit.

## IDs people can read

Story **key**: 2–6 capitals or digits from the slug (`cart-checkout` → `CART`); the file name; it never changes. People read a story as `[AREA] KEY` with its title. Tickets `CART-T1`, milestones `CART-M1` (pm); ACs `AC1` in the story's file, `CART-AC1` elsewhere (ba); findings `F1` in the story (`CART#F1` elsewhere); issues `I3`. To the user, an ID comes with its short title once per line: `F3 (save fails on second click)`.
