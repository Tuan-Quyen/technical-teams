---
description: "Review: code-reviewer ∥ security (∥ dba when the diff calls for it) on a diff, merged into one verdict; no code changes"
argument-hint: "[branch | path | commit range] — default: current changes"
---

# /technical-team:review

Review this target with the technical team: $ARGUMENTS

Load `technical-team:run-kit` and run this per its §2 *Running a pipeline*. Slug: `review-<branch or date>`.

## When to use

- "Review / check this diff / audit security". No code changes.
- No target → uncommitted changes plus the branch vs its base; nothing there → `HEAD~1..HEAD`.

## As a step

| Mode | Parent step | Runs | Hands back |
|---|---|---|---|
| `gate` | `feature` 5, `fix` 5, `infra` 3, `new` 4 | step 2 on the parent story's diff, for the reviewers in the story's `gates` (code-reviewer always); each brief carries `Story: <KEY>` and that reviewer's known findings; no step 3–4 | each reviewer's `Verdict:` line (the hook records it per gate) and findings in the parent story; FAIL → the parent's `fix` (findings) |

## Steps

| # | Step | Agent | Gate / verify |
|---|---|---|---|
| 1 | Scope | – (`git status`, `git diff --stat`) | the same scope goes into every brief |
| 2 | Review, in parallel | `technical-team:team-code-reviewer` · `technical-team:team-security` · `technical-team:team-dba` when `node ${CLAUDE_PLUGIN_ROOT}/tools/team-state.mjs triggers --diff` names it | each reviewer's `- Verdict:` line |
| 3 | Report | – | one verdict (PASS only if every reviewer passes), the de-duplicated findings by severity with `file:line`, and a fix order |
| 4 | Close | – | as run-kit §2 *Check-only* |

- Findings on a diff that no open story owns → offer `${CLAUDE_PLUGIN_ROOT}/commands/triage.md` for the ones the user picks (qa imports and ranks them; source `review-<branch or date>`; disputed ones stay in the reply only); an open story's findings stay with that story.

## Done when

- As a step: each gate's verdict and findings are in the parent story.
- One verdict with findings by severity and a fix order; no code changed; open stories untouched.
