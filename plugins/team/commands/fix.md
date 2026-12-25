---
description: "Fix a bug: intake (the contract: the regression test of the symptom) → debugger reproduces and proves the cause, unless it is already shown → the owner (developer, dba, devops) fixes, test first → checks → code-reviewer ∥ the gates the diff calls for (qa smoke, security, dba) → fix rounds; every fix is a ticket on the board"
argument-hint: "<bug, error message, failing test, issue ID (I3, or I3 I5 on one file) or ticket ID (CART-T3)> [+<gate>] [-<gate>]"
---

# /technical-team:fix

Fix this bug with the technical team:

$ARGUMENTS

Load `technical-team:run-kit` and run this per its §2 *Running a pipeline* and § The flow.

## When to use

- A bug, an error, a failing test, wrong behaviour. Empty request → ask for the bug or symptom, then stop.
- **Story** — `I<n>` → run-kit §2 *Issue ID*. The bug lies in a ticket of an open story (named, `CART-T3`, or the cause found in its `files`) → no new story: it is that story's finding, fixed by its own loop. Otherwise a one-ticket story (`<KEY>-T1`); its owner is the one the debugger names (developer, dba for data, devops for infra).
- **Several issues in one story** → one debugger for all whose cause is not shown, `contract.accept` has a regression test per issue, one builder. One that is not a bug, cannot be reproduced or needs a decision → before the build, take it out of the story: back to `backlog.json` as `open`, never `drop` (that closes them all). After the build starts they close together.
- `+<gate>` / `-<gate>` in `$ARGUMENTS` → the story's `gates` / `skip` (§ The flow 5; never `-code-reviewer`).

## As a step

| Mode | Parent step | Runs | Hands back |
|---|---|---|---|
| `findings` | the fix rounds of `feature`, `new`, `infra` and this command | step 3 only, for the parent story's open blocking findings (and the ones the user picked) as one batch (run-kit `qa-loop.md`): a finding already has its evidence and cause, so no debugger; one developer (devops for infra) per owner ticket, the finding lines | each finding `fixed` or `challenged`; the parent re-runs its checks and gates |
| `symptom` | a parent step meets a failure with an unclear cause, or a `stalled` finding the user sent to the debugger | steps 2–3 for that symptom in the parent story | as `findings` |

## Steps

| # | Step | Agent | Gate / verify |
|---|---|---|---|
| 1 | Intake | – (§ The flow 1; `contract.accept` = the regression test of the symptom the user sees; `scope`, `out`) | three lines shown to the user → their go; the cause already shown (§ The flow 3) → skip 2 |
| 2 | Reproduce and root cause | `technical-team:team-debugger` with the full symptom (error text, stack trace, failing command, environment) | smallest repro, the cause at `file:line`, the owner; the contract corrected where the repro shows otherwise. No bug (cannot reproduce, the premise is wrong) → ask the user: drop (`team-state.mjs drop <KEY> not-a-bug`), keep open, or more information. The user only asked for the cause → report and stop |
| 3 | Fix | the owner of the cause (the debugger names it): `technical-team:team-developer`, `team-dba` (data), `team-devops` (infra), with the root cause | the cause, the change and its files shown → the user's go; Evidence shows the regression test failing before and passing after; it does not fail as described → step 2. Several fix options, or risk to shared code, data or security → the user decides |
| 4 | Checks | – (the orchestrator runs build, lint, tests) | green; red → back to the owner with the output |
| 5 | Gates, in parallel | Skill `technical-team:review` (as a step: gate) ∥ Skill `technical-team:test` (as a step: smoke) when `qa` is in `gates` | each gate's `Verdict:` line |
| 6 | Fix rounds | Skill `technical-team:fix` (as a step: findings), then 4 and the gates that must re-run | each round's findings and files shown → a go; no open blocking finding, or the user's answer at the cap |
| 7 | Handoff | the story's `suggest`, then orchestrator §6 | the report gives the root cause in one paragraph |

## Done when

- The regression test fails on the unfixed code and passes after; every gate in `gates` PASS (the hook closes the ticket, its issue and the story); orchestrator §6 is done.
- Or the debugger found no bug and the user dropped the story (`team-state.mjs drop`).
- As a step: the batch's findings are `fixed` or `challenged` in the parent story.
