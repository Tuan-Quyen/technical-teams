---
name: triage-board
description: "Ranks issues, groups them into parallel batches and tracks each batch's run. Load for `/technical-team:triage`, to run, check, merge or retry a batch, or for a request from the board page."
---

# triage-board — rank, batch, report, run

## When to load

`/technical-team:triage` (any argument), or a request about a batch `B<n>`. The script does the grouping, the state and every page or table; run it in the project folder:

```
tb = python3 ${CLAUDE_PLUGIN_ROOT}/skills/triage-board/scripts/triage_board.py
```

## Principles

### 1. The script writes the report

**Data in, page out: never write or edit HTML, a board table or a batch list by hand.**

- `tb` renders `.team/triage/index.html` after every change and prints the markdown summary: show it as it is.
- A wrong page = wrong data: fix the issue in `backlog.json` or the batch with `tb`. A look the template lacks is a change to the plugin (`assets/board.html`).

Test: no HTML and no issue table in your own output.

### 2. An issue is complete when it is triaged

**The one agent that reads the code fills everything a batch session and the user need, once.**

- Fields (team-qa Work 9): `title`, `desc`, `type`, `severity`, `area`, `files`, `accept`, `depends`, `needs`. Nothing to build → type `check`.
- `files` decides the grouping: two issues on one file never land in two batches. Missing files = a possible conflict.

Test: a session that sees only the issue could start on it.

### 3. A batch is one session, one worktree, one branch

**Parallel only where files are disjoint and nothing is waited for.**

- Only the user starts a batch (chat, or a request from the page). Their go covers local commits on the batch's branch; never a push or a merge.
- One command per batch session; issues on the same file share one story and one round of gates, and pass or fail together.

Test: every running batch has its own session ID on the board.

### 4. A result is read, never believed

**`tb collect` reads each issue's status from the stories on the branch; the hooks wrote it after the gates passed.**

- "Done" in a session's last message is a claim. Fixed on a branch does not unblock others: merged does.

Test: every issue shown as passed is closed in its story on the branch.

## Method

1. **Rank** — the steps of `/technical-team:triage` (qa → advisers → pm).
2. **Group** — `tb plan`, then read the batches once: a dependency or conflict the files do not show → `tb move`; a name people understand → `tb name`. The summary lists the issues left out and why.
3. **Report** — show the printed summary and the hub's address (`control-center` Method 1). `.team/triage/index.html` is for this computer, never published.
4. **Act** — on the user's word only: `references/batch-run.md`.

```
tb plan --lang <vi|en: the user's> [--max <n>]
tb name <B> <words>
tb move <I…> <B|new>
tb priority <I> <P1|P2|P3>
tb close <I> <verified|wontfix|not-a-bug|duplicate>     the user's call
tb reset <B>                                            a dead run
```

## Done when

- `tb plan` ran without an error, its summary is shown, the user has the hub's address.
- No batch started without the user's word; each started one is `running` with its session, later `review`, `failed` or merged.

## References

| Reference | Holds | Read when |
|---|---|---|
| `batch-run.md` | starting batch sessions, a request from the page, collecting, merging, retrying, no session tool | a batch is to be run, checked, merged or retried |
