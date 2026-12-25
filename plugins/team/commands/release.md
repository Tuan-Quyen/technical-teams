---
description: "Release readiness: qa ∥ security ∥ devops (∥ dba) → changelog → GO / NO-GO; nothing is deployed"
argument-hint: "[version]"
---

# /technical-team:release

Prepare a release with the technical team: $ARGUMENTS

Load `technical-team:run-kit` and run this per its §2 *Running a pipeline*.

## When to use

- "Ready to release? / prepare version X". Nothing is deployed.
- Range = last tag (`git describe --tags --abbrev=0`) → `HEAD`; no tag yet → all history.
- **No story** — a release builds nothing: no story, and no `Story:` line in the gates' briefs (a verdict there would land on a story).
- **Version** — resolve it before step 1. Given → use it. No tag → `0.1.0`. Else propose the next semver from the range's commits (any breaking → major, else any `feat` → minor, else patch) and use it.

## As a step

| Mode | Parent step | Runs | Hands back |
|---|---|---|---|
| `gate` | `new` 5 (version from the parent) | steps 1–3; only the gates whose code changed since the last milestone passed | GO / NO-GO with its reasons to the parent; no close |

## Steps

| # | Step | Agent | Gate / verify |
|---|---|---|---|
| 1 | Gates, in parallel | `technical-team:team-qa` — full suite and a smoke check of the main flows · `technical-team:team-security` — the range plus a dependency audit · `technical-team:team-devops` — build, config names, migration order, deploy and rollback readiness (local checks only), in its reply · `technical-team:team-dba` — only if migrations were added in the range | each gate's PASS / FAIL |
| 2 | Notes | `technical-team:team-writer` drafts the CHANGELOG / release notes for the range, breaking changes first, and a **Known issues** list: the open bugs in `.team/ISSUES.md`, ID and title (none → leave it out); shown as a draft, written on the user's go | version is the orchestrator's: confirm it matches the range's changes or flag a mismatch; do not pick another |
| 3 | Report | – | **GO** or **NO-GO** with reasons, blocking items, test results and the exact commands the user runs (tag, push, deploy, rollback) |

- NO-GO on any open story (Running in `.team/TASKS.md`) with an open blocking finding.
- NO-GO on any open issue with severity blocker or critical, or priority P1, that the user has not accepted in this run (their words quoted in the report).
- A gate's blocking finding left open is in the NO-GO's blocking items; the user picks which become issues → `technical-team:team-qa` in `QA mode: import`.

## Done when

- A GO / NO-GO with its reasons and the user's exact commands. Nothing tagged, pushed or deployed.
- As a step: the verdict is back with the parent.
