# Sprint planning and risks

> Used by: orchestrator, pm · Read when: `standup plan`, a sprint plan, standup signals or sprint close

Output: `backlog.json` `sprint` and risks, the tickets' `sprint` (run-kit `workspace.md` § Sprint). `TASKS.md` and `ISSUES.md` are generated from them.

## Steps and who takes part

| # | Step | Who | Input → output | Gate |
|---|---|---|---|---|
| 1 | Goal | user (orchestrator asks) | goal or epic, length → one-line goal; default 1 week | goal stated |
| 2 | Backlog | orchestrator | `team-state.mjs report` (open stories, `todo` tickets), open P1/P2 issues in `backlog.json` → candidate list | – |
| 3 | Spec the new epic | ba (+ designer for UI) | a goal or epic with no spec → open its story with a contract, run ba (+ designer) of the flow (run-kit § The flow 2): the spec with its ACs, each story Must, Should or Could in the Handoff | ba's questions → the user |
| 4 | Unknowns | architect (+ dba for schema) | new contract, data or stack → the flow's architect step: design and proposed tickets; an unknown too big to plan → a spike ticket and a risk | shown with the spec and the tickets, one go (run-kit § The flow 2) |
| 5 | Breakdown | pm (`tickets.md`) | proposed tickets → tickets with owner, files, depends, ACs | the plan check printed on save: clean |
| 6 | Fit | pm | tickets + priority + goal → committed scope, not-fit list, critical path, risks | SKILL.md Principle 6 |
| 7 | Commit | user | the plan shown → OK: committed backlog issues become stories (`from-issue`), pm writes the sprint; stories wait before their build (run-kit § The flow 3) | SKILL.md Principle 5 |

- **Who does the work** — ticket owners are `developer`, `dba` or `devops` only (`tickets.md`). Spec, design, review, security, qa and docs are pipeline steps of the story, not tickets: their roles join when the story runs.
- **Critical path** — the longest chain of `depends` in tickets; longer than the sprint can carry → a risk.
- **Issues** — a P1/P2 issue enters the sprint as its story (`from-issue I<n>` → ticket `I<n>-T1`); qa keeps the issue, pm its priority.
- After the OK, `/technical-team:run` or the story's command builds; a sprint never holds back a pipeline step.

## Sprints

- `sprint.current` / `sprint.next`: `{id: S<n>, goal, start, end}`; dates from the brief's date, never guessed. A committed ticket has `sprint: S<n>`.
- Progress = tickets done / tickets in the sprint (`report`); no estimates.
- Planning: SKILL.md Principle 6; the rest go into the next sprint. Work that runs early moves into the sprint it ran in.
- Close: pm's review (committed vs done tickets, carry-over by ID; unfinished tickets get the next sprint), then `team-state.mjs close-sprint .team` archives the done stories and closed issues and makes `next` current.

## Risks and blockers

- A risk is a thing that may happen and hurt the plan (a contract not pinned, a migration on a big table, an unknown API, a critical path longer than the sprint): an issue `type: risk` in `backlog.json`, `severity` for its impact, `desc` with likelihood, owner role and mitigation, `source`. No source → not a risk. New ID from `nextIssue`, raised in the same write.
- A blocker is a ticket the hooks set `blocked` (its builder's Handoff); pm names the reason and who unblocks it. A risk that happens becomes a blocker or a bug for qa.
- Open findings, open questions and blocker/critical issues are sources; cite them, never copy their detail.

## Signals (standup)

- pm runs only on the `report` signals: blocked, stalled, sprint ended, open risks. Each gets an action or owner in pm's handoff; no status report is written anywhere.
- Statuses are the hooks'; pm reads them, never writes one.
