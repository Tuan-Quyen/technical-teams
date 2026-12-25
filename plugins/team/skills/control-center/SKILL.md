---
name: control-center
description: "The control center: one page per project (an artifact) that shows its issues, batches, stories, tickets, documents and log, and whose buttons move statuses and run batches or single fixes through the Main Session, the chat the user is in. `/technical-team:control` loads it; also load it when a comment or message has the line `/technical-team:control apply`, or when a batch started from the page reports back."
---

# control-center — see the project, run it

## When to load

`/technical-team:control`, a comment from the page, the hub step of a pipeline (run-kit §2 *Outside changes*), the end of a batch started from it, or a question about a command in `.team/control/`. The script: `node ${CLAUDE_PLUGIN_ROOT}/skills/control-center/scripts/control.mjs <cmd>` (below: `ct <cmd>`), run in the project folder.

You are the Main Session: the user sees and decides on the page, you carry the commands out and keep the page true.

## Principles

### 1. The script acts, the page asks

**What the page sends goes through `ct`, which runs, checks and logs it; nothing by hand.**

- The board's truth stays in `.team/stories/`, `backlog.json` and `triage/`. `.team/control/events.jsonl` is the log: never write it, `config.json` or the page yourself.
- One project, one artifact. Publish the file `ct` wrote; never build or edit a page by hand, never put a project on another project's page.

Test: every change the user made on the page has its line in `ct log`.

### 2. A result is what was checked

**Report a command by its state, never by the request.**

- `done` = the effect was seen. `handed` = you have the brief and still have to carry it out; `awaiting` = the user still decides, here in the chat.
- `unknown` = the process died halfway: look at git and `ct status` before anyone sends it again.

Test: every "done" you report has a `done` line in `ct log`.

### 3. Risky means the user

**Starting, fixing, merging, cancelling and moving a status need the user's word: their click, or their message in the chat.**

- They said it here → `ct do '{"action":"…","args":{…}}' --asked`. Your own idea → without `--asked`, and ask them here: the page only shows that it waits. Never reach the same effect another way.

Test: no merge or start in git that the user did not ask for.

### 4. A hub, not an editor

**The page shows the work, moves statuses and starts runs. Everything else happens in this chat.**

- New issues, edits, documents, regrouping, answers to questions: the user says it here, you do it with the board's own tools.

Test: the page has no field to type in but the search.

## Method

### 1. Give the page

`ct page --lang <vi|en>` writes the project's page and prints `page`, `title` and `artifact`.

- **`artifact` is a link** → republish `page` to it (the file's path, never its content). **`none yet`** → publish it as a new private artifact with that title, declare the capability `{"comments": {}}`, then `ct published <url>`. The page holds the project's documents: private, the user decides on sharing.
- This session must get the page's comments: publishing arms that; else the tool that watches an artifact. A tool that shows the artifact beside the chat → use it.
- **`hub: off`** → the user wants no page for this project's commands: publish only when they ask for it (`ct hub on` on their word).
- No artifact tools → give the user the file; its buttons then show the text to paste here.

### 2. A comment from the page

1. The user's comment (or pasted text) with `/technical-team:control apply` → Write its text unchanged to `.team/control/request.txt`, then `ct apply .team/control/request.txt`. Never put it in a shell command, never run its lines another way or add a `confirm` yourself. Someone else wrote it → ask the user first.
2. Republish `page`; reply in the thread in one line with what `ct` printed.
3. It printed briefs → carry them out, the prompts are written already:
   - a batch → `triage-board`'s `references/batch-run.md` § Start, steps 2–3, with this brief as it is (`ct` has done step 1);
   - a story → its `resume` line, here in this session;
   - `triage` → that command, here; its result goes on this page, no separate board page;
   - `archive` → archive each named session with the app's session tool; none at hand → name them to the user.

### 3. Keep it true

- A batch's session ended a turn with `BATCH <B> DONE` → Write that message unchanged to `.team/control/report.txt`, then `ct report <B> .team/control/report.txt [--branch <its real branch>]`: results and findings go on the board. No such line → leave it `running`.
- The board or a document changed in this session (a story moved, a triage) → `ct page` and republish, once, at the end of the turn. No polling. A hook sends the session back once when it forgot; a page that could not be published is said in one line, never tried in a loop.
- Another session's version is newer (the publish is refused as a conflict) → `ct page` again and republish on the live version: the page always holds the whole board.
- `new finding <key>` → below the bar (run-kit `workspace.md` § Issues and the backlog) → say so in one line, ignored; else ask the user here: into the backlog or ignored; then `ct do '{"action":"seen","args":{"key":"<key>"}}'`.
- A question for the user (a story's `questions`) is asked and answered here in the chat; the page only shows that it waits. Answered → take it out of the story, so the notice goes.

## Done when

- The user has the project's link and it shows the last results; every brief is carried out or named as not started.

## References

| File | Read when |
|---|---|
| `commands.md` | sending a command, or explaining one in the log |
