# Sprint planning and risks

> Used by: orchestrator, pm · Read when: `standup plan`, a sprint plan, standup signals or sprint close

Output: `backlog.json` `sprint` and risks, the tickets' `sprint` (run-kit `workspace.md` § Sprint).

## Steps and who takes part

| # | Step | Who | Input → output | Gate |
|---|---|---|---|---|
| 1 | Goal | user (orchestrator asks) | goal or epic, length (default 1 week) → one-line goal | goal stated |
| 2 | Backlog | orchestrator | `team_state.py report` (open stories, `todo` tickets), open P1/P2 issues → candidate list | – |
| 3 | Spec the new epic | ba (+ designer for UI) | no spec yet → open its story with a contract, run ba (+ designer) of run-kit § The flow 2 → ACs, each story Must, Should or Could | ba's questions → the user |
| 4 | Unknowns | architect (+ dba for schema) | new contract, data or stack → design and proposed tickets; too big to plan → a spike ticket and a risk | one go, with the spec and the tickets |
| 5 | Breakdown | pm (`tickets.md`) | proposed tickets → tickets with owner, files, depends, ACs | the plan check printed on save: clean |
| 6 | Fit | pm | tickets + priority + goal → committed scope, not-fit list, critical path, risks | SKILL.md Principle 6 |
| 7 | Commit | user | the plan shown → OK: committed backlog issues become stories (`from-issue`), pm writes the sprint | SKILL.md Principle 5 |

- **Who does the work** — ticket owners are `developer`, `dba` or `devops` only. Spec, design, review, security, qa and docs are pipeline steps of the story, not tickets.
- **Critical path** — the longest chain of `depends` in tickets; longer than the sprint can carry → a risk.
- **Issues** — a P1/P2 issue enters the sprint as its story (`from-issue I<n>` → ticket `I<n>-T1`); qa keeps the issue, pm its priority.
- After the OK, stories wait before their build (run-kit § The flow 3) until `/technical-team:run` or the story's command; a sprint never holds back a pipeline step.

## Sprints

- Fields, dates from the brief's date, never guessed:
  ```
  sprint.current, sprint.next   {id: S<n>, goal, start, end}
  a committed ticket            sprint: S<n>
  ```
- Progress = tickets done / tickets in the sprint (`report`); no estimates.
- What did not fit goes into the next sprint; work that runs early moves into the sprint it ran in.
- Close: pm's review (committed vs done, carry-over by ID; unfinished tickets get the next sprint), then `team_state.py close-sprint .team`.

## Risks and blockers

- **Risk** = a thing that may happen and hurt the plan (a contract not pinned, a migration on a big table, an unknown API, a critical path too long). No source → not a risk. An issue in `backlog.json`, new ID from `nextIssue`, raised in the same write:
  ```
  type "risk" · severity = its impact · desc = likelihood, owner role, mitigation · source
  ```
- **Blocker** = a ticket the hooks set `blocked`; pm names the reason and who unblocks it. A risk that happens becomes a blocker or a bug for qa.
- Open findings, open questions and blocker/critical issues are sources; cite them, never copy their detail.

## Signals (standup)

- pm runs only on the `report` signals: blocked, stalled, sprint ended, open risks. Each gets an action or owner in pm's handoff; no status report is written, no status set.
