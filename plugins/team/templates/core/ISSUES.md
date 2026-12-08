# Issues

> Owner: **team-qa** — type, severity, area, duplicates; qa adds rows and sets every status (triage, test, import, an item's final qa run). A non-blocking finding is not a row by default: the user picks which become issues. A commit naming the ID in its subject (`fix(cart): … (I3)`) sets the row `fixed <hash>` (hook); an item set done sets its rows `fixed`; reopen = back to `open`. **team-pm** sets only `Priority` and the row order (triage, from qa's severity and the advisers' answers). The orchestrator only sets `item` and `in-progress` when an item starts from a row. Everyone else reads it.
> IDs: `I<n>`, project-wide, never reused: take the `Next ID` line below and raise it; it survives compaction, so a removed row's ID is never handed out again. Elsewhere write the ID with its title: `I3 (double charge on retry)`.
> Severity: blocker · critical · major · minor · trivial. Priority: P1 next · P2 this milestone · P3 backlog.
> Status: new · open · needs-info · in-progress · fixed · duplicate · not-a-bug · wontfix.
> Source `escaped <slug>`: a bug in code a closed item changed (qa, from git and `.team/archive/`); the retro counts these as escaped bugs.
> **Budget:** one row per issue, sorted by priority then severity; `Title` ≤ 8 words, `Source` ≤ 8 words. Closed rows (fixed, duplicate, not-a-bug, wontfix) are removed by the item's last qa run, `standup tidy` and compaction; git keeps them. `Item` names an open item only (– once it closes).

Next ID: I2

| ID | Title | Type | Severity | Priority | Area | Status | Source | Item |
|---|---|---|---|---|---|---|---|---|
| I1 | <symptom, ≤ 8 words> | bug / enhancement / debt | major | P1 | CART | open | <user · `cart-checkout#F2` · qa run · `escaped cart-checkout`> | – |

Needs info: <I4 — what is missing, ≤ 15 words — or "none">
Duplicates: <I5 → I2, or "none">
