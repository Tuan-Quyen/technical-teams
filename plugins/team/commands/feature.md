---
description: "Build a feature by tier: T0 developer → code-reviewer · T1 ba → developer → code-reviewer (∥ security) → qa E2E · T2 ba → (designer) → architect → pm → qa pre-check → developer → code-reviewer ∥ security → qa E2E → writer"
argument-hint: "<feature description or issue ID (I3)> [--small | --tier T0|T1|T2]"
---

# /technical-team:feature

Build this feature with the technical team:

$ARGUMENTS

Load `technical-team:run-kit` and run this per its §2 *Running a pipeline*.

## When to use

- A new capability, or a change to how the product behaves. A bug → `fix`.
- Empty request → ask what to build, then stop.
- **Tier** (run-kit §2). **T0** — `--small` is the user's flag only: it applies only when `$ARGUMENTS` contains `--small` (or `--tier T0`); never pick it yourself. A request that looks small (no new screen, contract or migration): you may suggest `--small` in one line before step 1 and wait for the user's yes.

## Steps

| # | Step | Agent → writes | Gate / verify |
|---|---|---|---|
| 1 | Requirements | `technical-team:team-ba` → `.team/requirements/<slug>.md` | questions → the user, answers back verbatim |
| 2 | Design | `technical-team:team-designer` → `.team/frontend-design/<slug>.md` | every AC has a screen |
| 3 | System design | `technical-team:team-architect` → `.team/system-design/<slug>.md` (+ `technical-team:team-dba` for schema) | show a summary, wait for the user's OK |
| 4 | Tickets | `technical-team:team-pm` → tickets in `.team/stories/<KEY>.json` | the plan check printed when the story is saved: clean |
| 5 | QA pre-check | `test` (as a step: pre-check): the ACs only, no test plan | a spec issue stops the build |
| 6 | Build | `technical-team:team-developer` per ticket (migrations → `technical-team:team-dba`) | build, lint and test evidence in the Handoff |
| 7 | Review | `review` (as a step: gate): code-reviewer; ∥ security when the diff touches auth, user input, secrets, payments or personal data; ∥ dba when it touches schema or queries | PASS, or blocking findings → `fix` (as a step: findings) |
| 8 | Test | `test` (as a step: feature): one E2E run once every ticket is built and review passed | PASS, or blocking findings → `fix` (as a step: findings), then 7 and 8 again |
| 9 | Docs | `technical-team:team-writer` if usage, API or operations changed | – |
| 10 | Close | orchestrator §6 | the story `done` by the hook |

### By tier

| Step | T0 | T1 | T2 |
|---|---|---|---|
| 1 | 2–5 expected-behaviour bullets in the story's `notes` instead | ✓ — at most 5 ACs and 200 words, no PRODUCT.md edit | ✓ |
| 2 | — | only a changed screen | user-facing UI |
| 3 | — | — | ✓ |
| 4 | no pm: one developer ticket | no pm: one developer ticket from the ACs and the files they touch | ✓ |
| 5 | — | — | ✓ |
| 6 | ✓ | ✓ | ✓ |
| 7 | code-reviewer | ✓ | ✓ |
| 8 | — (you re-run the test suite yourself) | ✓ | ✓ |
| 9 | — | if needed | if needed |

- Step 8 runs once, after the last ticket passed review: a ticket of a multi-ticket build gets no qa run of its own.
- With `--small`: exactly one developer brief, no parallel groups, no ticket split by the orchestrator.
- **Gates** — set when the story is written: T0 `code-reviewer`; T1/T2 `code-reviewer`, `qa`; add `security` or `dba` before step 7 first spawns it. The hook closes the story when all of them PASS at the current `round`.
- Blocking findings from step 7 or 8 → `fix` (as a step: findings) as one batch, then review and retest (run-kit `qa-loop.md`); unclear cause → `fix` (as a step: symptom).

## Done when

- Every gate in `gates` PASS at the current `round` with no open blocking finding (the hook closes the story), and orchestrator §6 is done.
