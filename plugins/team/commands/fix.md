---
description: "Fix a bug with the technical team, from its proven cause to a regression-tested fix"
argument-hint: "<bug, error message, failing test, issue ID (I3, or I3 I5 on one file) or ticket ID (CART-T3)> [+<gate>] [-<gate>]"
---

# /technical-team:fix

Fix this bug with the technical team:

$ARGUMENTS

Load `technical-team:run-kit` and run this per its §2 *Running a pipeline* and § The flow.

## When to use

- A bug, an error, a failing test, wrong behaviour. Empty request → ask for the bug or symptom, then stop.
- **Story**:
  ```
  I<n>                                    run-kit §2 Issue ID
  a ticket of an open story (CART-T3, or
  the cause is in its files)              no new story: a finding of that story, fixed by its own loop
  anything else                           a one-ticket story <KEY>-T1, owner = the one the debugger names
  ```
- **Several issues in one story** → one debugger for all whose cause is not shown, a regression test per issue in `contract.accept`, one builder; they close together.
  - One is not a bug, cannot be reproduced or needs a decision → before the build, move it back to `backlog.json` as `open`; never `drop` (that closes them all).
- `+<gate>` / `-<gate>` → the story's `gates` / `skip` (§ The flow 5; never `-code-reviewer`).

## As a step

| Mode | Parent step | Runs | Hands back |
|---|---|---|---|
| `findings` | the fix rounds of `feature`, `new`, `infra` and this command | step 3 only: the story's open blocking findings (and the ones the user picked) as one batch, no debugger, one developer (devops for infra) per owner ticket (run-kit `qa-loop.md`) | each finding `fixed` or `challenged`; the parent re-runs its checks and gates |
| `symptom` | a failure with an unclear cause, or a `stalled` finding the user sent to the debugger | steps 2–3 for that symptom in the parent story | as `findings` |

## Steps

| # | Step | Agent | Gate / verify |
|---|---|---|---|
| 1 | Intake | – (§ The flow 1; `contract.accept` = the regression test of the symptom the user sees) | three lines shown → the go; the cause already shown (§ The flow 3) → skip 2 |
| 2 | Reproduce and root cause | `technical-team:team-debugger` with the full symptom (error text, stack trace, failing command, environment) | smallest repro, the cause at `file:line`, the owner; the contract corrected where the repro shows otherwise |
| 3 | Fix | the cause's owner, with the root cause: `technical-team:team-developer`, `technical-team:team-dba` (data), `technical-team:team-devops` (infra) | the cause, the change and its files shown → the go; the regression test fails before, passes after |
| 4 | Checks | – (the orchestrator runs build, lint, tests) | green; red → back to the owner with the output |
| 5 | Gates, in parallel | Skill `technical-team:review` (as a step: gate) ∥ Skill `technical-team:test` (as a step: smoke) when `qa` is in `gates` and the change is not trivial (§ The flow 5) | each gate's `Verdict:` line |
| 6 | Fix rounds | Skill `technical-team:fix` (as a step: findings), then 4 and the gates that must re-run | each round has its go; no open blocking finding, or the user's answer at the cap |
| 7 | Handoff | the story's `suggest`, then orchestrator §6 | the report gives the root cause in one paragraph |

- **Step 2, no bug** (cannot reproduce, wrong premise) → ask: drop (`team_state.py drop <KEY> not-a-bug`), keep open, or more information.
- **Step 2, only the cause was asked** → report and stop.
- **Step 3, the test does not fail as described** → step 2. Several fix options, or risk to shared code, data or security → the user decides.

## Done when

- The regression test fails on the unfixed code and passes after; every gate in `gates` PASS (the hook closes the ticket, its issue and the story); orchestrator §6 is done.
- Or the debugger found no bug and the user dropped the story (`team_state.py drop`).
- As a step: the batch's findings are `fixed` or `challenged` in the parent story.
