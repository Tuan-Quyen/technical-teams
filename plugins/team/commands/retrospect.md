---
description: "Audit how the team performed in recent sessions and propose improvements; you pick what to apply"
argument-hint: "[days 7-30, default 14] [--project <name part>] [--exclude-project <name part>] [--since <date>] [--include-dev]"
---

# /technical-team:retrospect

Retrospect: $ARGUMENTS

Load `technical-team:run-kit` and run this per its §2 *Running a pipeline*. No story, no edits to the plugin.

## When to use

- "How has the team done / retro / what should the team change". Re-run after a release or every few weeks of use.
- The report stays local (transcripts hold the user's prompts and code): say so if the user asks to share it.

## Steps

| # | Step | Agent | Gate / verify |
|---|---|---|---|
| 1 | Retrospect | `technical-team:team-retrospector` with Bash, Read, Write `.team/retrospect/` and the brief lines below | Handoff `done` with window, version and session count; the report (≤600 words) in the reply, unless zero sessions on this version |
| 2 | Report | – | show the report as it came; nothing is written |
| 3 | Pick | – ask which proposals to draft; then `technical-team:team-retrospector` again with `Proceed: <the user's words>` | full files in `drafts/`, diffs in `changes.md` under `.team/retrospect/<YYYY-MM-DD>/` |

- **Brief lines**:
  ```
  Window: <days from the request, default 14> <flags from the request>
  Exclude session: ${CLAUDE_SESSION_ID}
  Plugin root: ${CLAUDE_PLUGIN_ROOT}
  Language: <the language the user writes in>
  ```
- Applying a proposal changes the plugin source: by the user or in its own session, never started unasked.

## Done when

- The user has the top recommendations with their refs; nothing applied unasked.
