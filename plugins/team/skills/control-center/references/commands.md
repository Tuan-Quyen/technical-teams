# Commands of the control center

> Used by: the Main Session · Read when: sending a command or reading the log

`ct do '{"action":"start","args":{"batch":"B1"}}' --asked` prints `{id, action, state, note}`. `--asked` = the user asked for it in the chat; without it the command waits for their word. `confirm` in the result → ask them the `note` here, then send the same command with that `"confirm"`. Exit code 1 = failed or refused.

| Action | Args | Effect |
|---|---|---|
| `start` | `batch` | hands over the brief of a ready batch, or of a retry; a blocked one is handed over when nothing blocks it; what its issues `needs` is confirmed first. Done when `tb running` recorded its session |
| `fix` | `issue` | the same for one issue: it becomes a batch of its own |
| `work` | `story` | hands over the brief to resume a story here. Done when the story moved |
| `triage` | – | asks this session to rank the issues and group them: run `/technical-team:triage`. Done when the board was planned again |
| `archive` | `batch?` | a finished batch (none named: all of them) leaves the page. The brief names the sessions to archive |
| `status` | `issue`, `to` (`open`, `verified` for a check that is fine, `wontfix`, `not-a-bug`, `duplicate`) / `ticket`, `to` (`todo`, `doing`, `blocked`, `done`, `dropped`) | moves a status by hand; `done` without its gates and `dropped` are confirmed first; a ticket's issues follow |
| `merge` | `batch` | merge, run `checks`, commit; a conflict or a red check changes nothing; never pushes |
| `cancel` | `batch`, `discard?` | takes the run off the board; its branch stays, its session is the user's to close |
| `seen` | `key` | a finding is dealt with: it leaves the page (no `--asked`) |
| `sync` | – | reads the running batches' branches again (no `--asked`) |
| `approve` / `reject` | `cmd` | the user's answer to a waiting command; `reject` also drops a handed one |

States: `running`, `handed` (this session has the brief), `awaiting` (the user answers in the chat), `confirm` (asked first, nothing ran), `done`, `failed`, `rejected`, `cancelled`, `unknown` (the process died: check before repeating).

`config.json`: `checks` run before a merge is committed (`ct checks '<command>'`, on the user's word), `deny` a list of actions nobody may run (the user sets it in the file), `lang`, `page` (the artifact), `hub` (`ct hub off`, on the user's word: this project's commands keep no page).
