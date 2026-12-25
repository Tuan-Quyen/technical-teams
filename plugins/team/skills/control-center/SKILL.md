---
name: control-center
description: "The control center (hub): the project's page on the user's own computer, served by a small Node server. It shows issues, batches, stories, tickets, documents and the log; its buttons move statuses and merge by themselves, and bring batches, fixes and stories to the Main Session, the chat the user is in. `/technical-team:control` loads it; also load it for a pipeline's hub step, when a background `control.mjs wait` ends, or when a batch's session reports back."
---

# control-center — see the project, run it

## When to load

`/technical-team:control`, the hub step of a pipeline (run-kit §2 *Task list and hub*), the end of a `wait`, the end of a batch, or a question about a command in `.team/control/`. The script: `node ${CLAUDE_PLUGIN_ROOT}/skills/control-center/scripts/control.mjs <cmd>` (below: `ct <cmd>`), run in the project folder.

You are the Main Session: the user sees and decides on the page, you carry out what the server hands you.

## Principles

### 1. The script acts, the page asks

**What the user clicks is run, checked and logged by the server; what needs Claude reaches you as a brief. Nothing by hand.**

- The board's truth stays in `.team/stories/`, `backlog.json` and `triage/`. `.team/control/events.jsonl` is the log: never write there yourself, except `report.txt` (Method 3).
- One project, one page, on this computer only: never publish it, copy it into an artifact or open the port to others. Its address holds a key: show it to the user, put it nowhere else.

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

Test: the page has no field to type in but the search and the filter.

## Method

### 1. Open the page and wait

1. `ct open --lang <vi|en>` starts the server when none runs and prints `hub` (the address), `chat`, and `design` while the designer's page of styles waits for a pick. `hub: not here` → this session is in the cloud: say so in one line, skip the rest of this Method.
2. Show the page beside the chat when a tool opens a local address in the app's browser pane; else give the user the address as a link. Once per session.
3. `ct wait` **in the background** (Bash `run_in_background`, `timeout` 7200000). It costs nothing while it runs. It ends when the user clicks something for you, and that end wakes you, also in the middle of nothing else to do.

- One chat takes the clicks: the last one that waits. A batch's own session never waits.
- No background commands here → tell the user: clicks for Claude stay queued until they type `/technical-team:control`.

### 2. A wait ended

It prints one of these:

- **Briefs** → they are the user's clicks on their own page, already checked and logged: that is their word for exactly these. Carry them out, then `ct wait` again in the background, before you start long work, so the next click is not left waiting:
  - `prompt` (a batch) → `triage-board`'s `references/batch-run.md` § Start, steps 2–3, with this brief as it is (the server has done step 1);
  - `resume` (a story, or one ticket of it) → that line, here in this session;
  - `triage` → that command, here;
  - `archive` → archive each named session with the app's session tool; none at hand → name them to the user.
- A click is the word to start, not the go for what will be written: run-kit §2 *Proceed* still applies, asked here.
- **Another wait took over**, or **no click**: do what it says, nothing else.

You are at work on something else → finish the step you are in, then take the brief; two stories that change the same files never run at once: say which one waits.

### 3. Keep it true

- The page reads the board every 2 seconds: nothing to refresh.
- A batch's session ended a turn with `BATCH <B> DONE` → Write that message unchanged to `.team/control/report.txt`, then `ct report <B> .team/control/report.txt [--branch <its real branch>]`: results and findings go on the board. No such line → leave it `running`.
- `new finding <key>` → below the bar (run-kit `workspace.md` § Issues and the backlog) → say so in one line, ignored; else ask the user here: into the backlog or ignored; then `ct do '{"action":"seen","args":{"key":"<key>"}}'`.
- A story's `questions` are answered in the session that works on it: a batch's in the batch's session, any other here. The page names that session and copies a listed option; never ask a batch's question here too. Answered → that session takes it out of the story, so the notice goes.

## Done when

- The user has the address, a `wait` runs, and every brief is carried out or named as not started.

## References

| File | Read when |
|---|---|
| `commands.md` | sending a command, or explaining one in the log |
