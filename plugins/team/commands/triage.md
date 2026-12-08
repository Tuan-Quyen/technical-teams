---
description: "Rank the project's issues in .team/backlog.json: qa sets type, severity and area, merges duplicates and flags what needs info; ba (and architect, security when needed) advise; pm sets priority; you pick what to fix"
argument-hint: "[file with a loose issue list, or issues pasted inline]"
---

# /technical-team:triage

Triage the issues: $ARGUMENTS

Load `technical-team:run-kit` and run this per its §2 *Running a pipeline*. No story, no code changes; qa, then advisers in parallel, then pm.

## When to use

- "Sort / rank / which issue first", or several bugs or issues at once (a list, a file of them).
- Re-run at each milestone close or when `new` issues pile up; with fewer than ~5 open issues, ranking by hand in the reply is cheaper than a spawn.

## Steps

| # | Step | Agent | Gate / verify |
|---|---|---|---|
| 1 | Collect | – | read `.team/ISSUES.md` (the generated view); no `.team/backlog.json` → qa creates it in step 2 (`{"v": 2, "nextIssue": 1, "sprint": {"current": null, "next": null}, "issues": []}`) |
| 2 | Assess | `technical-team:team-qa` with Write `.team/backlog.json` and the mode line below | every new or open issue has type, severity and area; duplicates merged |
| 3 | Advise | `technical-team:team-ba` ∥ `technical-team:team-architect` (∥ `technical-team:team-security`), each Write: none | ba: business impact per issue (AC, BR or user flow hit; Must / Should / Could). architect: effort (d) and fix risk, only for issues that are not obvious one-file fixes. security: only issues touching auth, user data, secrets or payments: exploitable or not |
| 4 | Prioritise | `technical-team:team-pm` with Write `.team/backlog.json` (`priority` only), the pm line below and the advisers' answers verbatim | every new or open issue has a priority; each P1 has a one-line reason |
| 5 | Report | – | the top issues (P1, then P2) as `I3 (title) · severity · priority · area`, the `needs-info` ones with their question, the duplicates merged |

- **Import** — a file or pasted list in the request → pass it to qa in step 2 to import as `new` issues (IDs from `nextIssue`, raised in the same write; `source` = that file or "user"; the user's wording, split only what is clearly two issues). Never edit or delete the source file; offer to after step 5.
- **Mode line** — `QA mode: triage. Static, no test runs. For each new or open issue in .team/backlog.json set type, severity and area from its text and the code; merge duplicates into the oldest ID (status duplicate); unclear → needs-info with what is missing. Leave priority as it is: pm sets it next.` Name the open stories' keys (`TASKS.md`) under **Constraints**: their issues are not ranked here.
- **Skip advisers** — no issue new or changed in step 2 → skip steps 3–4; a `needs-info` issue gets no adviser.
- **pm line** — `PM mode: triage. Set priority (P1 next · P2 this milestone · P3 backlog) on each new or open issue in .team/backlog.json from qa's severity, ba's impact, architect's effort and risk, security's call and the board's capacity; never change another field. Severity is not priority: a rare blocker can be P2, a common minor P1.`
- **Pick** — ask which to fix: each one is `/technical-team:fix I<n>` (a bug) or `/technical-team:feature I<n>` (an enhancement or debt). Do not start one unasked; the pick runs in this session as that pipeline.

## Done when

- The ranked issues are shown and the user picks what to fix; nothing started unasked.
