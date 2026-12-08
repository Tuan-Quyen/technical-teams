---
description: "Fix a bug by tier: debugger → developer → review → qa smoke (T2 adds security and reports); every fix is a ticket on the board"
argument-hint: "<bug, error message, failing test, issue ID (I3) or ticket ID (CART-T3)> [--tier T1|T2]"
---

# /technical-team:fix

Fix this bug with the technical team:

$ARGUMENTS

Load `technical-team:run-kit` and run this per its §2 *Running a pipeline*.

## When to use

- A bug, an error, a failing test, wrong behaviour. Empty request → ask for the bug or symptom, then stop.
- **Tier**: T1 or T2 (run-kit §2). Below T2 no gate writes a report file: the debugger's brief says `Write: –` and its reproduction and root cause stay in its handoff; pass them to the next briefs verbatim.
- **Story** — `I<n>` → run-kit §2 *Issue ID*. The bug lies in a ticket of an open story (named, `CART-T3`, or step 1's root cause in its `files`) → no new story: it is that story's finding, fixed by its own loop. Otherwise, before step 1, a one-ticket story (`<KEY>-T1`, owner developer, dba for a data fix).
- **Gates** — `code-reviewer`, `qa`, plus `security` when step 4 runs it.

## As a step

| Mode | Parent step | Runs | Hands back |
|---|---|---|---|
| `findings` | the review/test loop of `feature`, `new`, `infra` and this command | step 3 only, for the parent story's open blocking findings as one batch (run-kit `qa-loop.md`): one developer (devops for infra) per owner ticket, each finding's test is its regression test, the finding lines; no debugger, no step 2 | `round` + 1 after the batch, each finding `fixed` or `challenged`; the parent's next `review` and `test` gates re-check them |
| `symptom` | a parent step meets a failure with an unclear cause, or a `stalled` finding the user sent to the debugger | steps 1–3 for that symptom in the parent story | as `findings` |

## Steps

| # | Step | Agent | Gate / verify |
|---|---|---|---|
| 1 | Root cause | `technical-team:team-debugger` with the full symptom (error text, stack trace, failing command, environment) | a reproduction and a root cause with `file:line`. The user only asked for the cause → stop here and report |
| 2 | Confirm | – | several fix options, or risk to shared code, data or security → show the user and wait |
| 3 | Fix | `technical-team:team-developer` with the root cause (`technical-team:team-dba` for data fixes) | first the regression test, failing; then the fix; Evidence shows it failing before and passing after |
| 4 | Review | `review` (as a step: gate); ∥ security if the bug is security-related or T2 | PASS, or blocking findings → `fix` (as a step: findings) |
| 5 | Verify | `test` (as a step: smoke): the screen or function the bug names, its regression test, the related suite | PASS, or blocking findings → `fix` (as a step: findings), then 4 and 5 again |
| 6 | Close | orchestrator §6 | the report gives the root cause in one paragraph |

## Done when

- The regression test fails on the unfixed code and passes after; every gate in `gates` PASS (the hook closes the ticket, its issue and the story); orchestrator §6 is done.
- As a step: the batch's findings are `fixed` or `challenged` in the parent story.
