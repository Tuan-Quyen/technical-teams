---
name: control-center
description: "The project's local page (hub) that shows the work and brings the user's clicks to this chat. Load for `/technical-team:control`, a pipeline's hub step, when a background `control.py wait` ends, or when a batch's session reports back."
---

# control-center — see the project, run it

## When to load

`/technical-team:control`, the hub step of a pipeline (run-kit §2 *Task list and hub*), the end of a `wait` or of a batch, or a question about a command in `.team/control/`. Run the script in the project folder:

```
ct = python3 ${CLAUDE_PLUGIN_ROOT}/skills/control-center/scripts/control.py
```

You are the Main Session: the user sees and decides on the page, you carry out what the server hands you.

## Principles

### 1. The script acts, the page asks

**What the user clicks is run, checked and logged by the server; what needs Claude reaches you as a brief. Nothing by hand.**

- The truth stays in `.team/stories/`, `backlog.json` and `triage/`. Never write in `.team/control/`, except `report.txt` (Method 3).
- One project, one page, this computer only: never publish it, copy it into an artifact or open the port. Its address holds a key: show it to the user, put it nowhere else.

Test: every change the user made on the page has its line in `ct log`.

### 2. A result is what was checked

**Report a command by its state, never by the request.**

```
done      the effect was seen
handed    you have the brief and still have to carry it out
awaiting  the user still decides, here in the chat
unknown   the process died halfway: look at git and ct status before anyone sends it again
```

Test: every "done" you report has a `done` line in `ct log`.

### 3. Risky means the user

**Starting, fixing, merging, cancelling and moving a status need the user's word: their click, or their message in the chat.**

- They said it here → with `--asked`. Your own idea → without it, and ask them here. Never reach the same effect another way.
  ```
  ct do '{"action":"…","args":{…}}' --asked
  ```

Test: no merge or start in git that the user did not ask for.

### 4. A hub, not an editor

**The page shows the work, moves statuses and starts runs. Everything else happens in this chat.**

- New issues, edits, documents, regrouping, answers: the user says it here, you do it with the board's own tools.

Test: the page has no field to type in but the search and the filter.

## Method

### 1. Open the page and wait

1. `ct open --lang <vi|en>` starts the server when none runs and prints `hub` (the address), `chat`, and `design` while the page of samples waits for a pick. `hub: not here` (a cloud session) → say so in one line, skip the rest of this Method.
2. Show the page in the app's browser pane when a tool opens a local address, else give the link. Once per session.
3. `ct wait` **in the background** (Bash `run_in_background`, `timeout` 7200000). It ends, and wakes you, when the user clicks something for you.

- One chat takes the clicks: the last one that waits. A batch's own session never waits.
- No background commands here → tell the user: clicks for Claude stay queued until they type `/technical-team:control`.

### 2. A wait ended

1. **Briefs** → the user's clicks, already checked and logged: their word for exactly these.
2. Run `ct wait` again in the background before long work.
3. Carry each out:
   ```
   prompt   a batch → triage-board references/batch-run.md § Start, steps 2–3, brief unchanged (the server did step 1)
   resume   a story, or one ticket of it → that line, here in this session
   triage   that command, here
   archive  archive each named session with the app's session tool; none at hand → name them to the user
   ```

- A click is the word to start, not the go for what will be written: run-kit §2 *Proceed* still applies, asked here.
- **Another wait took over**, or **no click** → do what it says, nothing else.
- At work on something else → finish the step you are in, then take the brief. Two stories that change the same files never run at once: say which one waits.

### 3. Keep it true

- The page reads the board every 2 seconds: nothing to refresh.
- **A batch's turn ended with `BATCH <B> DONE`** → Write that message unchanged to `.team/control/report.txt`, then run the line below. No such line → leave it `running`.
  ```
  ct report <B> .team/control/report.txt [--branch <its real branch>]
  ```
- **`new finding <key>`** → below the bar (run-kit `workspace.md` § Issues and the backlog) → one line, ignored; else ask the user: backlog or ignored. Then:
  ```
  ct do '{"action":"seen","args":{"key":"<key>"}}'
  ```
- **A story's `questions`** → answered in the session that works on it (a batch's: there, never here too); that session then takes it out of the story.

## Done when

- The user has the address, a `wait` runs, and every brief is carried out or named as not started.

## References

| File | Read when |
|---|---|
| `commands.md` | sending a command, or explaining one in the log |
