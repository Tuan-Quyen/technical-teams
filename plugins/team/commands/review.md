---
description: "Review a diff for quality and security and get one verdict; no code changes"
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
| `gate` | `feature` 5, `fix` 5, `infra` 3, `new` 4 | step 2 on the parent story's diff, for the reviewers in its `gates` (code-reviewer always); each brief has `Story: <KEY>` and that reviewer's known findings | each reviewer's `Verdict:` line (recorded by the hook) and findings in the parent story; FAIL → the parent's `fix` (findings) |

## Steps

| # | Step | Agent | Gate / verify |
|---|---|---|---|
| 1 | Scope | – (`git status`, `git diff --stat`) | the same scope goes into every brief |
| 2 | Review, in parallel | `technical-team:team-code-reviewer` ∥ `technical-team:team-security` (∥ `technical-team:team-dba` when the command below names it) | each reviewer's `- Verdict:` line |
| 3 | Report | – | one verdict (PASS only if every reviewer passes), de-duplicated findings by severity with `file:line`, a fix order |
| 4 | Close | – | as run-kit §2 *Check-only* |

```
python3 ${CLAUDE_PLUGIN_ROOT}/tools/team_state.py triggers --diff
```

## Done when

- As a step: each gate's verdict and findings are in the parent story.
- One verdict with findings by severity and a fix order; no code changed; open stories untouched.
