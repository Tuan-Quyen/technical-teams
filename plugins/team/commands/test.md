---
description: "QA writes the missing integration/E2E/acceptance tests for an item's acceptance criteria only, runs them, and flags missing unit coverage for the developer"
argument-hint: "[scope or item slug]"
---

# /technical-team:test

Test with the technical team: $ARGUMENTS

Load `technical-team:run-kit` and run this per its §2 *Running a pipeline*.

## When to use

- "Add tests / is this covered". No production code changes.
- Scope: an item slug, a path, or the current changes (`git diff --stat`). Criteria: the item's ACs (`.team/requirements/<slug>.md`), else documented behaviour (qa lists what it assumed). Only those ACs: no exploratory, no other areas.

## As a step

| Mode | Parent step | Runs | Hands back |
|---|---|---|---|
| `pre-check` | `feature` 5 (T2), `new` 4 | step 2 before any code, `QA mode: pre-check` | the ACs reviewed; a spec issue stops the parent for its owner |
| `smoke` | `fix` 5 | step 2 on the parent item: `QA mode: smoke` the first time, then `retest` with the known findings | as `feature` |
| `feature` | `feature` 8 (T1, T2), `new` 4 (each milestone) | step 2 once every ticket is built and review passed: `QA mode: feature` (one E2E run) the first time, then `retest` with the known findings | the verdict (`verdicts.qa`, with not-run), findings and non-blocking findings in the parent item; FAIL → the parent's `fix` (findings) |

Steps 3–4 do not run as a step; no `ISSUES.md` rows except the item's source row, which the run whose PASS closes the item names.

## Steps

| # | Step | Agent | Gate / verify |
|---|---|---|---|
| 1 | Scope | – | scope and criteria named in the qa brief |
| 2 | Test | `technical-team:team-qa`, `QA mode: test`: writes the missing integration, E2E and acceptance tests for the ACs in scope, runs them with the related suite | a verdict with the ACs covered |
| 3 | Report | – | the verdict, the ACs covered and the findings (failing tests) |
| 4 | Close | – | as run-kit §2 *Check-only* |

- Missing unit/component coverage is a finding owned by developer, not a test qa writes → offer to brief `technical-team:team-developer` for them.
- Failures caused by production code are bugs: qa adds each as a `new` row in `.team/ISSUES.md` (say so in its brief, with Write `.team/ISSUES.md`); suggest `/technical-team:fix <ID>`, do not fix them here.

## Done when

- As a step: the verdict, findings and not-run checks are in the parent item.
- The missing tests exist and ran; every failure is an `ISSUES.md` row or a finding for developer.
