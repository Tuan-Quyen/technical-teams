---
name: triage-board
description: "The triage method and its board: rank the backlog, let the script group the issues into batches that can run in parallel, render the report page and summary from data, then run each batch in its own session and worktree and collect the results. `/technical-team:triage` loads it; also load it when the user asks to run, merge, retry or check a triage batch, or sends a request from the board page."
---

# triage-board — rank, batch, report, run

## When to load

`/technical-team:triage` (any argument), or a request about a batch `B<n>`. The script does the grouping, the state and every page or table: `node ${CLAUDE_PLUGIN_ROOT}/skills/triage-board/scripts/triage-board.mjs <cmd>` (below: `tb <cmd>`), run in the project folder.

## Principles

### 1. The script writes the report

**Data in, page out: never write or edit HTML, a board table or a batch list by hand.**

- `tb` renders `.team/triage/index.html` after every change and prints the markdown summary: show its output as it is.
- A wrong page = wrong data: fix the issue in `backlog.json` or the batch with `tb`, never the page. A look the template lacks is a change to the plugin (`assets/board.html`).

Test: no HTML and no issue table in your own output.

### 2. An issue is complete when it is triaged

**The one agent that reads the code fills everything a batch session and the user need, once.**

- `title`, `desc` (≤25 words: what goes wrong, for whom), `type`, `severity`, `area`, `files` (paths it will touch, `:line` allowed), `accept` (≤25 words: the check that shows it is done), `depends` (issue IDs that must be merged first, for a reason in the code or a risk), `needs` (what must be up first: app, sign-in, device; only when there is something). Nothing to build → type `check`.
- `files` decides the grouping: two issues on one file never land in two batches. Missing files = a possible conflict.

Test: a session that sees only the issue could start on it.

### 3. A batch is one session, one worktree, one branch

**Parallel only where files are disjoint and nothing is waited for.**

- Only the user starts a batch (chat, or a request sent from the page). Their go covers the local commits on the batch's branch; never a push, never a merge.
- One command per batch session; issues on the same file share one story and one round of gates, and pass or fail together; how each story runs is the orchestrator's choice there.

Test: every running batch has its own session ID on the board.

### 4. A result is read, never believed

**`tb collect` reads each issue's status from the stories on the branch; the hooks wrote it after the gates passed.**

- "Done" in a session's last message is a claim. Fixed on a branch does not unblock others: merged does.

Test: every issue shown as passed is closed in its story on the branch.

## Method

1. **Rank** — the steps of `/technical-team:triage` (qa → advisers → pm).
2. **Group** — `tb plan --lang <vi|en: the user's> [--max <n>]`. Read the batches once: a dependency or conflict the files do not show → `tb move <I> <B|new>`; a name people understand → `tb name <B> <words>`. Every open issue is in a batch; the summary lists those left out and why.
3. **Report** — show the printed summary, then the page: a tool that publishes files from disk → publish `.team/triage/index.html` (the file's path, never its content), private, `comments` capability declared (`{"comments": {}}`), then `tb published <url>`; already published → republish the same page. No such tool → give the user the file.
4. **Act** — on the user's word only: `references/batch-run.md`.

Edits (`tb`): `name`, `move <I…> <B|new>`, `priority <I> <P1|P2|P3>`, `close <I> <verified|wontfix|not-a-bug|duplicate>` (the user's call), `reset <B>` (a dead run). After any change republish the page once, at the end.

## Done when

- `tb plan` ran without an error, its summary is shown, the page is published or handed over.
- No batch started without the user's word; each started one is `running` with its session, later `review`, `failed` or merged.

## References

| Reference | Holds | Read when |
|---|---|---|
| `batch-run.md` | starting batch sessions, a request from the page, collecting, merging, retrying, no session tool | a batch is to be run, checked, merged or retried |
