---
description: "Write and run the tests a story still needs; no production code changes"
argument-hint: "[scope or story key]"
---

# /technical-team:test

Test with the technical team: $ARGUMENTS

Load `technical-team:run-kit` and run this per its §2 *Running a pipeline*.

## When to use

- "Add tests / is this covered". No production code changes.
- Scope: a story key, a path, or the current changes (`git diff --stat`).
- Criteria: the story's `contract.accept` and ACs (`.team/work/<KEY>.md`), else documented behaviour (qa lists what it assumed). Only those: no exploratory, no other areas.

## As a step

| Mode | Parent step | Runs | Hands back |
|---|---|---|---|
| `smoke` | `fix` 5 | step 2 on the parent story: `QA mode: smoke` the first time, then `retest` with the known findings | as `feature` |
| `feature` | `feature` 5, `new` 4 (each milestone) | step 2 once every ticket is built, in parallel with review: `QA mode: feature` (one E2E run) the first time, then `retest` with the known findings | qa's `Verdict:` line (recorded by the hook) and findings in the parent story; FAIL → the parent's `fix` (findings) |

Steps 3–4 do not run as a step; qa adds no issues.

## Steps

| # | Step | Agent | Gate / verify |
|---|---|---|---|
| 1 | Scope | – | scope and criteria named in the qa brief |
| 2 | Test | `technical-team:team-qa`, `QA mode: test`: writes the tests the ACs still need (specialist-rules *Just enough tests*), runs them with the related suite | the tests to add and their files shown → the user's go; a verdict with the ACs covered |
| 3 | Report | – | the verdict, the ACs covered and the findings (failing tests) |
| 4 | Close | – | as run-kit §2 *Check-only* |

- Main logic with no unit test → a finding owned by developer: offer to brief `technical-team:team-developer`.
- A failure caused by production code → a bug in the report, never fixed here: suggest `/technical-team:fix` for each that passes the bar.

## Done when

- As a step: the verdict, findings and not-run checks are in the parent story.
- The tests needed exist and ran; every failure is a finding or a line below the bar in the report.
