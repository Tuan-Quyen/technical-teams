# run-kit §4 · Workspace `.team/`

> Used by: the orchestrating session · Read when: creating or checking a `.team/` file, a story, an issue or an ID; working in a git worktree

`${CLAUDE_PLUGIN_ROOT}` here is not a shell variable: substitute run-kit's base directory (shown when the skill loads) without `/skills/run-kit`. Templates: `${CLAUDE_PLUGIN_ROOT}/templates/core/`.

## Files written by hand

Three, no others: a new kind of file needs an answer to "which agent does what wrong without it?".

| File | Holds | Who writes | Lives |
|---|---|---|---|
| `work/<KEY>.md` (`STORY.md`) | Spec · Design · Screens · Decisions of one story; an unneeded part = `none` | ba · architect · designer, each its part | until done, then the hook moves it to `archive/<KEY>.md`; a small story has none |
| `ARCHITECTURE.md` | stack, folder tree, pattern, conventions, commands (test account name + its env var, never a secret), decisions | architect | always |
| `DESIGN.md`, only with a UI | style, foundations, components, layout, motion, patterns, wording, accessibility, decisions | designer | always |

- Small settled edits in all three: the orchestrating session (run-kit §4).
- `work/design-options.html` (three samples) is temporary: writing `DESIGN.md` sends it to `archive/`.
- After each write the hook names missing, unknown or empty sections, sizes and dead paths (`team_state.py docs`).

## The rest

| File | Kind | Who writes |
|---|---|---|
| `stories/<KEY>.json` — run state, `tickets[]`, `issues[]` of one story | source of truth | orchestrating session (plan fields), pm (tickets, priority, sprint), qa (its issues); **statuses: the hooks** |
| `backlog.json` — `nextIssue`, `sprint`, issues with no story, risks | source of truth | qa (issues, triage statuses), pm (risks, priority, sprint), orchestrating session (a picked issue); **statuses: the hooks** |
| `TASKS.md`, `ISSUES.md` | views, generated on every board write | nobody: a write is refused |
| `archive/<KEY>.md` — spec of a done story: **what the product does now**; a later `### Replaces` takes its ACs out, the last one deletes it | moved and trimmed by the hook | orchestrating session, only an AC that a story without a file changed |
| `archive/dropped/<KEY>.md` — a story dropped with nothing built; replaces nothing | moved by the hook | nobody |
| `archive/<sprint>.jsonl` — one line per ticket / issue closed in that sprint | written by `close-sprint` | nobody; read only to trace a bug |
| `triage/` — `board.json`, `index.html`; git-ignored | written by `triage_board.py` | nobody by hand |
| `control/` — `events.jsonl` (log, last 2,000 lines + what is open), `config.json`, `server.json` (address, key), `main.json` (the chat that takes clicks), `inbox/` (clicks not taken); git-ignored | written by `control.py`, `hub.py` | nobody by hand |
| `team.json` — the project's gates (code-reviewer always runs) | config, checked on write | the user, or on their word |

```json
{"gates": {"always": ["qa"], "never": ["dba"], "paths": {"security": ["src/legacy/**"]}}}
```

Write the board with Write or Edit only; a shell write (`>`, heredoc, `sed -i`, python, `node -e`) is refused. The way round is the CLI (§ Commands).

## Statuses move on events, never by hand

| Event | Move | Hook |
|---|---|---|
| spawn of developer / dba / devops with `Ticket: <KEY>-T<n>` | ticket → `doing`, its issues → `in-progress` | PreToolUse Agent |
| builder Handoff `blocked` | `doing` → `blocked` | SubagentStop |
| builder Handoff `done` | ticket built (stays `doing`); after a FAIL at this `round`: `round` + 1, once per batch; the diff fills the fields below | SubagentStop |
| gate Handoff `- Verdict: FAIL` | the story's verdict; tickets owning an open blocking finding → `doing`, to rebuild | SubagentStop |
| every gate in `gates` last said `PASS` (code-reviewer at the story's `round`), no open blocking finding | built tickets → `done`, issues → `fixed`; all done → story compacted | SubagentStop |

```
gates    + what the diff calls for, minus skip
suggest  + devops, writer, designer
outside  files this builder changed that no ticket of the story lists (tests and docs left out)
folders  new folders the tree in ARCHITECTURE.md does not show
```

- Refused writes: a changed `status`, `verdicts`, `round`, `closed` or `built`; a new blocking finding without `file:line` and `detail`; a new ticket that is not `todo`.
- qa may set an issue `new`, `open`, `needs-info`, `duplicate`, `not-a-bug`, `wontfix` (not on one `in-progress`).
- `PASS (not run: …)` → `verdicts.<gate>` `{v: "NOT-RUN", checks}`: the story stays open until the user's yes → `team_state.py accept <KEY> <gate>`.
- `accept <KEY> qa --trivial "<reason>"` → `verdicts.qa` `{v: "PASS", trivial}` and a line in `decisions`; the next build ends it.
  - Refused before code-reviewer's PASS at this `round`, and over qa's own `NOT-RUN` or FAIL at this `round`.
- Story `status` is derived: any ticket blocked → blocked, all done → done, any started → doing.
- After `git merge`, `git pull`, `gh pr merge`, and in `report`: the stories built but not closed, each with why.
- SessionStart prints:
  - stories only a not-run check keeps open; `doing` tickets untouched for 24 h (stalled); a ≤0.43 workspace to migrate;
  - drift: a view edited by hand, a status that disagrees with its tickets, a done ticket with an open blocker, a duplicate or reused issue ID, an open issue a commit names (open until a gate passes it), a ticket still `doing` after every gate passed because its builder never handed back `done` (also told after any board write).

## Story

`.team/stories/<KEY>.json`, one owning session; every builder ticket is in it, a one-step job still has one.

```json
{ "v": 2, "key": "CART", "slug": "fix-discount", "title": "Fix full discount total", "status": "doing",
  "contract": { "scope": "…", "accept": ["test/cart.test.js::100% off is 0"], "out": ["…"] },
  "step": "review", "next": "Fix F1 in CART-T1", "round": 1, "gates": ["code-reviewer", "qa"],
  "verdicts": { "qa": { "v": "FAIL", "round": 0 } },
  "findings": [{ "id": "F1", "title": "Full discount adds one cent", "by": "qa", "severity": "major", "blocking": true,
    "status": "open", "file": "src/cart.js:42", "test": "test/cart.test.js::100% off is 0", "detail": "100% off rounds up: total is 0.01, not 0", "owner": "CART-T1" }],
  "tickets": [{ "id": "CART-T1", "title": "Round the discount", "owner": "developer", "status": "doing", "files": ["src/cart.js"] }],
  "issues": [{ "id": "I3", "title": "Full discount adds a cent", "type": "bug", "status": "in-progress", "ticket": "CART-T1" }],
  "questions": [], "decisions": [], "notes": [] }
```

The orchestrating session writes:

```
contract   scope, accept, out (intake.md)            slug       the branch name; pipeline, step
next       ≤30 words                                 suggest    clear an agent once it ran
gates      every gate this story needs, before the first one runs (an early PASS of a partial list closes it);
           default code-reviewer; the diff adds; one leaves only through skip (the user's -<gate>)
findings   as their owners reported them             notes      ≤5
questions  {q, options}
decisions  {date, by, text}; skip: "design-options" = new UI without samples, on the user's word, for every story on the board
```

- Optional: `area` (`STORE`; shown `[AREA] KEY`); ticket `desc` (≤25 words), `priority`, `sprint`, `files`, `depends`, `acs`, `group`; finding `detail` (≤40 words), `file` (`path:line`), `reopened`, `challenge`.
- `title` ≤8 words / 60 characters. A blocking finding needs `file`, `test` (failing `path::name`, repro command or call path), `detail` (the scenario) and `owner` (its ticket).
- Done → the hook drops the run state, adds `closed`, moves `work/<KEY>.md` to `archive/`; the story stays on `TASKS.md` until the sprint closes. The CLI does the same on `accept`, `drop`, `close-sprint`.

## Issues and the backlog

**The bar.** An issue is created only when the user asked for it (`source: user…`), or when all four hold:

1. **Seen** — it happened: a failing test, a command's output, steps someone did (`seen`, ≤25 words). Read or inferred in the code is not seen.
2. **Hurts** — someone using the app as intended, today, gets a wrong result, loses data, is stopped or exposed (`hurts`, ≤25 words: who, doing what). Not "past 5,000 rows", "may mislead a maintainer", "the rule says".
3. **Needed** — the app still has that feature, and nobody accepted or closed this before (`## Decisions`, `contract.out`, a `wontfix`).
4. **Worth it** — the fix is smaller than the harm: no new layer, option, dependency or guard for a case nobody met.

- Below the bar, or in doubt → no issue, no ticket: one line in the report with the number it failed.
- A security hole or data loss that could not be tried → ask the user, never drop it silently.
- Debt, enhancements and trivial ones are the user's to ask for. A `check` needs `hurts` only. The hook checks the fields; 3 and 4 are yours to judge.

Fields:

- `I<n>` is project-wide, never reused: take `nextIssue` from `backlog.json` and raise it in the same write.
- An issue lives in the story that fixes it (`ticket` = its ticket), else in `backlog.json`. A bug in code a closed story changed: `escaped: <KEY>`.
- Triage fills `desc`, `files`, `accept` (≤25 words), `depends` (issue IDs to merge first) and `needs` (≤25 words: what must be up first: app, sign-in, device).
- Risks: `type: risk` in `backlog.json`, written by pm; no longer applies → `wontfix`.

### Work on an issue

```
in backlog.json              team_state.py from-issue I3 .team     → story I3, ticket I3-T1, next = the intake (from its accept, files)
several on the same file     team_state.py from-issue I3 I5 .team  → one story I3, one ticket, one round of gates, closed together
already in one open story    resume that story
belongs in an open story     add a ticket there, set the issue's ticket
type check                   no story, ticket or gate (from-issue refuses): qa in QA mode: check; the user closes it, verified,
                             once all of its accept was looked at; a defect it shows = a new issue
```

## Sprint

- `backlog.json` `sprint: {current, next}`, each `{id: S<n>, goal, start, end}`; its tickets have `sprint: S<n>`. Progress = tickets done / tickets in the sprint; no estimates.
- `close-sprint` writes the done stories' tickets and issues and the closed backlog issues to `archive/<S>.jsonl`, deletes them, makes `next` current (`--delete`: no archive).

## Commands

```
python3 ${CLAUDE_PLUGIN_ROOT}/tools/team_state.py <cmd> [.team]
report [--json]             done, doing, blocked, stalled, built but not closed, sprint progress, signals
check                       schema and plan rules: files, dependencies, cycles, overlap in a group, ACs in no ticket
drift · render · docs       drift · the views · the hand-written files (sections, sizes, dead paths)
triggers <files> | --diff   the gates and agents these files call for
from-issue I<n>…            backlog issues → a story
accept <KEY> <gate>         the user accepts a not-run check
accept <KEY> qa --trivial "<reason>"   a trivial change code-reviewer confirmed: PASS without a qa run
drop <KEY> <not-a-bug|wontfix|duplicate|verified>   nothing to fix (the user's call): open tickets dropped, issues closed, story done
settle <KEY>                some tickets dropped: its spec, cut to what was built, goes to archive/
close-sprint [--delete]     § Sprint
merge-backlog               in a stopped git merge: backlog.json by issue ID, views rendered, staged
migrate [--write]           a ≤0.43 workspace → stories and backlog; dry run first, --write on the user's OK; old files in archive/v1/
```

Evidence (test output, repro steps, round details) lives in handoffs and test files, never in a `.team/` document.

## Worktree sessions

- `.team/` gitignored → link it before the first brief; briefs name paths through the link:
  ```
  ln -s <main checkout>/.team <worktree>/.team
  ```
  Writes through the link refused → use the worktree's own `.team/`, give the user the exact `cp` back at the close.
- `.team/` tracked → the worktree's copy rides on its branch.
- Only the session that opened `stories/<KEY>.json` writes it; another session reads it and works on its own story.
- Branch: `<type>/<slug>` (`feat/`, `fix/`, `docs/`, `chore/`).

## Spec rules

In `specialist-rules`. Feedback during the loop is a finding in the story, not a spec edit.

## IDs people can read

```
story      CART          2–6 capitals or digits from the slug (cart-checkout); the file name; never changes; shown [AREA] KEY + title
ticket     CART-T1       milestone  CART-M1 (pm)
AC         AC1 in the story's file, CART-AC1 elsewhere (ba)
finding    F1 in the story, CART#F1 elsewhere        issue      I3
```

To the user, an ID comes with its short title once per line: `F3 (save fails on second click)`.
