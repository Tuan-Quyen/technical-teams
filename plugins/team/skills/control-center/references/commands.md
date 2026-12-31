# Commands of the control center

> Used by: the Main Session · Read when: sending a command or reading the log

```
ct do '{"action":"start","args":{"batch":"B1"}}' --asked   → {id, action, state, note}; exit code 1 = failed or refused
```

- `--asked` = the user asked for it in the chat; without it the command waits for their word.
- `confirm` in the result → ask them the `note` here, then send the same command with that `"confirm"`.

| Action | Args | Effect |
|---|---|---|
| `start` | `batch` | hands over the brief of a ready batch or a retry; a blocked one when nothing blocks it; its `needs` confirmed first. Done when `tb running` recorded its session |
| `fix` | `issue` | the same for one issue: it becomes a batch of its own |
| `work` | `story`, `ticket?` | hands over the brief to resume a story here, or build one ticket. Done when the story moved |
| `triage` | – | run `/technical-team:triage` here. Done when the board was planned again |
| `archive` | `batch?` | a finished batch (none named: all) leaves the page; the brief names the sessions to archive |
| `status` | `issue`, `to` (`open`, `verified`, `wontfix`, `not-a-bug`, `duplicate`) / `ticket`, `to` (`todo`, `doing`, `blocked`, `done`, `dropped`) | moves a status by hand; `done` without its gates and `dropped` are confirmed first; a ticket's issues follow; `verified` = a check that is fine |
| `merge` | `batch` | merge, run `checks`, commit; a conflict or a red check changes nothing; never pushes |
| `cancel` | `batch`, `discard?` | takes the run off the board; its branch stays, its session is the user's to close |
| `seen` | `key` | a finding is dealt with: it leaves the page (no `--asked`) |
| `sync` | – | reads the running batches' branches again (no `--asked`) |
| `approve` / `reject` | `cmd` | the user's answer to a waiting command; `reject` also drops a handed one |

States:

```
running · done · failed · rejected · cancelled
handed    this session has the brief
awaiting  the user answers in the chat
confirm   asked first, nothing ran
unknown   the process died: check before repeating
```

`config.json`:

```
checks  run before a merge is committed; set with ct checks '<command>', on the user's word
deny    actions nobody may run (the user sets it in the file)
lang    vi | en
```
