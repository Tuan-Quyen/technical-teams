---
description: "Fix a bug: the failing regression test is the contract → developer reproduces and fixes (debugger only when the cause cannot be found) → checks → code-reviewer ∥ the gates the diff calls for (qa smoke, security, dba) → fix rounds; every fix is a ticket on the board"
argument-hint: "<bug, error message, failing test, issue ID (I3) or ticket ID (CART-T3)> [+<gate>] [-<gate>]"
---

# /technical-team:fix

Fix this bug with the technical team:

$ARGUMENTS

Load `technical-team:run-kit` and run this per its §2 *Running a pipeline* and § The flow.

## When to use

- A bug, an error, a failing test, wrong behaviour. Empty request → ask for the bug or symptom, then stop.
- **Story** — `I<n>` → run-kit §2 *Issue ID*. The bug lies in a ticket of an open story (named, `CART-T3`, or the cause found in its `files`) → no new story: it is that story's finding, fixed by its own loop. Otherwise a one-ticket story (`<KEY>-T1`, owner developer, dba for a data fix).
- `+<gate>` / `-<gate>` in `$ARGUMENTS` → the story's `gates` / `skip` (§ The flow 5; never `-code-reviewer`).

## As a step

| Mode | Parent step | Runs | Hands back |
|---|---|---|---|
| `findings` | the fix rounds of `feature`, `new`, `infra` and this command | step 2 only, for the parent story's open blocking findings as one batch (run-kit `qa-loop.md`): one developer (devops for infra) per owner ticket, each finding's test is its regression test, the finding lines | `round` + 1 after the batch, each finding `fixed` or `challenged`; the parent re-runs its checks and gates |
| `symptom` | a parent step meets a failure with an unclear cause, or a `stalled` finding the user sent to the debugger | step 2 for that symptom in the parent story | as `findings` |

## Steps

| # | Step | Agent | Gate / verify |
|---|---|---|---|
| 1 | Contract | – (`contract.accept` = the failing regression test, named; `scope`, `out`) | shown to the user in one line |
| 2 | Reproduce and fix | `technical-team:team-developer` with the full symptom (error text, stack trace, failing command, environment) (`technical-team:team-dba` for data fixes); cannot reproduce or find the cause → `technical-team:team-debugger`, then developer with its root cause | Evidence shows the regression test failing before and passing after. Several fix options, or risk to shared code, data or security → the user decides. The user only asked for the cause → debugger only, report and stop |
| 3 | Checks | – (the orchestrator runs build, lint, tests) | green; red → back to the developer with the output |
| 4 | Gates, in parallel | `review` (as a step: gate) ∥ `test` (as a step: smoke) when `qa` is in `gates` | each gate's `Verdict:` line |
| 5 | Fix rounds | `fix` (as a step: findings), then 3 and the gates that must re-run | no open blocking finding, or the user's answer at the cap |
| 6 | Handoff | the story's `suggest`, then orchestrator §6 | the report gives the root cause in one paragraph |

## Done when

- The regression test fails on the unfixed code and passes after; every gate in `gates` PASS (the hook closes the ticket, its issue and the story); orchestrator §6 is done.
- As a step: the batch's findings are `fixed` or `challenged` in the parent story.
