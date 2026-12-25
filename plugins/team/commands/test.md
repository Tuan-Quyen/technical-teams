---
description: "QA writes the missing integration/E2E/acceptance tests for a story's acceptance criteria only, runs them, and flags missing unit coverage for the developer"
argument-hint: "[scope or story key]"
---

# /technical-team:test

Test with the technical team: $ARGUMENTS

Load `technical-team:run-kit` and run this per its §2 *Running a pipeline*.

## When to use

- "Add tests / is this covered". No production code changes.
- Scope: a story key, a path, or the current changes (`git diff --stat`). Criteria: the story's `contract.accept` and ACs (`.team/work/<KEY>.md`), else documented behaviour (qa lists what it assumed). Only those ACs: no exploratory, no other areas.

## As a step

| Mode | Parent step | Runs | Hands back |
|---|---|---|---|
| `smoke` | `fix` 4 | step 2 on the parent story: `QA mode: smoke` the first time, then `retest` with the known findings | as `feature` |
| `feature` | `feature` 5, `new` 4 (each milestone) | step 2 once every ticket is built, in parallel with review: `QA mode: feature` (one E2E run) the first time, then `retest` with the known findings | qa's `Verdict:` line (the hook records it), findings and non-blocking findings in the parent story; FAIL → the parent's `fix` (findings) |

Steps 3–4 do not run as a step; qa adds no issues (the story's own issues go `fixed` by the hook when every gate passes).

## Steps

| # | Step | Agent | Gate / verify |
|---|---|---|---|
| 1 | Scope | – | scope and criteria named in the qa brief |
| 2 | Test | `technical-team:team-qa`, `QA mode: test`: writes the missing integration, E2E and acceptance tests for the ACs in scope, runs them with the related suite | the tests to add and their files shown → the user's go; a verdict with the ACs covered |
| 3 | Report | – | the verdict, the ACs covered and the findings (failing tests) |
| 4 | Close | – | as run-kit §2 *Check-only* |

- Missing unit/component coverage is a finding owned by developer, not a test qa writes → offer to brief `technical-team:team-developer` for them.
- Failures caused by production code are bugs: list them in the report and suggest `/technical-team:fix` for each that passes the bar; do not fix them here. The ones the user picks become issues (§2 *Check-only*).

## Done when

- As a step: the verdict, findings and not-run checks are in the parent story.
- The missing tests exist and ran; every failure is a finding or a line below the bar in the report.
