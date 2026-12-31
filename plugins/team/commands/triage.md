---
description: "Rank the project's issues and group them into batches that can run in parallel"
argument-hint: "[file or pasted issue list] | run <B1 B2… | all> | merged <B1> | apply <lines from the board page>"
---

# /technical-team:triage

Triage the issues: $ARGUMENTS

Load `technical-team:run-kit` and run this per its §2 *Running a pipeline*, with `technical-team:triage-board`. No story, no code changes in this session.

## When to use

- "Sort / rank / which issue first", or several bugs or issues at once.
- Fewer than ~5 open issues → rank them in the reply, no spawn, no board. A click on the hub → every step, however few.
- `run`, `merged`, `apply`, `progress` → skip the steps below: triage-board's `references/batch-run.md`.

## Steps

| # | Step | Agent | Gate / verify |
|---|---|---|---|
| 1 | Assess | `technical-team:team-qa`, Write `.team/backlog.json`, `QA mode: triage`; the open stories' keys under **Constraints** (their issues are not ranked) | every new or open issue has type, severity, area, `desc`, `files`, `accept`, and `depends` where one must wait; duplicates merged |
| 2 | Advise | only for severity blocker or critical, or auth or payments (none → skip), Write: none: `technical-team:team-ba` (impact) ∥ `technical-team:team-architect` (effort, fix risk) ∥ `technical-team:team-security` (auth/payment: exploitable or not) | one line per issue each |
| 3 | Prioritise | `technical-team:team-pm`, Write `.team/backlog.json` (`priority` only), `PM mode: triage`, the advisers' answers verbatim | every new or open issue has P1 / P2 / P3; each P1 a one-line reason |
| 4 | Group and report | – (triage-board Method 2–3) | the summary shown as printed, the hub's address given; the `needs-info` ones with their question |
| 5 | Ask | – | which batches to run (`run B1 B3`, `run all`, the page's buttons), or one issue: `/technical-team:fix I<n>` |

- **Step 1, a file or pasted list** → qa also imports it as `new` issues (`source` = `user` or `user, <file>`, the user's wording). Never edit the source file.
- **Step 1, `Below the bar:` lines** → ask the user once, with the reasons: close (`wontfix` in `backlog.json`) or keep; closed before step 2.
- No issue new or changed in step 1 → skip steps 2–3.

## Done when

- The summary and the hub's address are shown and the user picks what to run; nothing started unasked.
- `run` / `merged` / `apply`: the board shows each named batch's new state.
