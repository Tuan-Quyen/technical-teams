---
description: "Control center: the project's own page (an artifact) to see its issues, batches, stories and documents, move statuses, and run batches or single fixes; every click goes to this session, which does the work and updates the page"
argument-hint: "[apply | status | log]"
---

# /technical-team:control

Open the control center: $ARGUMENTS

Load `technical-team:run-kit` and run this per its §2 *Running a pipeline*, with `technical-team:control-center`. No story, no specialist, no code changes.

## When to use

- The user wants to see and steer the project from a page instead of the chat. One command for one agent or one status question → answer it here (`status`), no page.

## Steps

| # | Step | Agent | Gate / verify |
|---|---|---|---|
| 1 | Make the page | – (`ct page`) | it prints the page and the known artifact |
| 2 | Give the page | – (control-center Method 1) | one private artifact for this project, with its link remembered |
| 3 | Carry out its commands | – (control-center Method 2–3) | applied, briefs carried out, results republished |
| 4 | Report | – (`ct status`) | what runs, what waits for the user |

- `apply` and command lines (a comment from the page) → step 3 only. `status` / `log` → that command's output in the user's words, nothing else.

## Done when

- The user has the project's link; nothing was started, merged or approved without their click.
