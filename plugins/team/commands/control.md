---
description: "Open the project's page on your computer to see and steer all the work"
argument-hint: "[status | log]"
---

# /technical-team:control

Open the control center: $ARGUMENTS

Load `technical-team:run-kit` and run this per its §2 *Running a pipeline*, with `technical-team:control-center`. No story, no specialist, no code changes.

## When to use

- The user wants to see and steer the project from a page instead of the chat.
- One status question → answer it here (`status`), no page.
- `status` / `log` → that command's output in the user's words, nothing else.

## Steps

| # | Step | Agent | Gate / verify |
|---|---|---|---|
| 1 | Open the page | – (control-center Method 1) | `ct open` printed the address; the user sees the page or has the link |
| 2 | Wait for clicks | – (control-center Method 1.3) | `ct wait` runs in the background; `ct open` says `chat: waiting` |
| 3 | Carry out its commands | – (control-center Method 2–3) | every brief carried out, then waiting again |
| 4 | Report | – (`ct status`) | what runs, what waits for the user |

## Done when

- The user has the page and this chat waits for its clicks; nothing was started, merged or approved without their click.
