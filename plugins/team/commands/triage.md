---
description: "Rank the project's issues in .team/backlog.json: qa sets type, severity and area and merges duplicates; ba ∥ architect ∥ security advise only on likely-P1 or auth/payment issues; pm sets priority; you pick what to fix"
argument-hint: "[file with a loose issue list, or issues pasted inline]"
---

# /technical-team:triage

Triage the issues: $ARGUMENTS

Load `technical-team:run-kit` and run this per its §2 *Running a pipeline*. No story, no code changes.

## When to use

- "Sort / rank / which issue first", or several bugs or issues at once. Fewer than ~5 open issues → rank them in the reply, no spawn.

## Steps

| # | Step | Agent | Gate / verify |
|---|---|---|---|
| 1 | Assess | `technical-team:team-qa`, Write `.team/backlog.json`, `QA mode: triage`; a file or pasted list in the request → also import it as `new` issues (`source` = that file or "user", the user's wording); name the open stories' keys under **Constraints** (their issues are not ranked) | every new or open issue has type, severity and area; duplicates merged |
| 2 | Advise | only for issues of severity blocker or critical, or touching auth or payments (none → skip): `technical-team:team-ba` (impact) ∥ `technical-team:team-architect` (effort, fix risk) ∥ `technical-team:team-security` (auth/payment: exploitable or not), each Write: none | one line per issue each |
| 3 | Prioritise | `technical-team:team-pm`, Write `.team/backlog.json` (`priority` only), `PM mode: triage`, the advisers' answers verbatim | every new or open issue has P1 / P2 / P3; each P1 a one-line reason |
| 4 | Report | – | the top issues as `I3 (title) · severity · priority · area`, the `needs-info` ones with their question; ask which to fix: `/technical-team:fix I<n>` or `/technical-team:feature I<n>`, never started unasked |

- No issue new or changed in step 1 → skip steps 2–3. Never edit the source file of an import.

## Done when

- The ranked issues are shown and the user picks what to fix; nothing started unasked.
