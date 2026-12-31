---
description: "Check release readiness and get a GO / NO-GO with release notes; nothing is deployed"
argument-hint: "[version]"
---

# /technical-team:release

Prepare a release with the technical team: $ARGUMENTS

Load `technical-team:run-kit` and run this per its §2 *Running a pipeline*.

## When to use

- "Ready to release? / prepare version X". Nothing is deployed.
- **No story** — and no `Story:` line in the gates' briefs (a verdict there would land on a story).
- **Range and version**, resolved before step 1:
  ```
  range     git describe --tags --abbrev=0 → HEAD; no tag → all history
  version   given → use it · no tag → 0.1.0 · else from the range's commits: any breaking → major, any feat → minor, else patch
  ```

## As a step

| Mode | Parent step | Runs | Hands back |
|---|---|---|---|
| `gate` | `new` 5 (version from the parent) | steps 1–3; only the gates whose code changed since the last milestone passed | GO / NO-GO with its reasons to the parent; no close |

## Steps

| # | Step | Agent | Gate / verify |
|---|---|---|---|
| 1 | Gates, in parallel | `technical-team:team-qa` ∥ `technical-team:team-security` ∥ `technical-team:team-devops` (∥ `technical-team:team-dba` when the range added migrations) | each gate's PASS / FAIL |
| 2 | Notes | `technical-team:team-writer` drafts the CHANGELOG / release notes | shown → written on the user's go; the version matches the range's changes, or the mismatch is flagged |
| 3 | Report | – | **GO** or **NO-GO** with reasons, blocking items, test results and the exact commands the user runs (tag, push, deploy, rollback) |

- **Step 1 scopes**:
  ```
  qa        the full suite + a smoke of the main flows
  security  the range + a dependency audit
  devops    build, config names, migration order, deploy and rollback readiness; local checks only, in its reply
  ```
- **Step 2 notes** — breaking changes first; a **Known issues** list: the open bugs in `.team/ISSUES.md`, ID and title (none → leave it out).
- **NO-GO** on any of:
  - an open story (Running in `.team/TASKS.md`) with an open blocking finding;
  - an open issue with severity blocker or critical, or priority P1, that the user has not accepted in this run (their words quoted);
  - a gate's blocking finding left open; the user picks which become issues.

## Done when

- A GO / NO-GO with its reasons and the user's exact commands. Nothing tagged, pushed or deployed.
- As a step: the verdict is back with the parent.
