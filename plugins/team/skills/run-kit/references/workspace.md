# run-kit §4 · Workspace `.team/`

> Used by: the orchestrating session · Read when: creating or checking a `.team/` file, the item JSON, an ID or a compaction; working in a git worktree

Every file, its one owner and template (`${CLAUDE_PLUGIN_ROOT}/templates/…`).

Spec files and their owners: run-kit §1 Writes; templates under `requirements/`, `design/`, `core/`, `adr/`, `reports/`. Besides those:

| File | Kind | Owner |
|---|---|---|
| `items/<slug>.json` — step, next action, round, findings, verdicts, questions | state | the orchestrating session (§ Item state) |
| `STATE.md` — open items, resume point | view, generated from `items/` | nobody writes it |
| `reports/<slug>/qa.md`, `review.md`, `security.md`, `debug.md` | T2 only | qa, code-reviewer, security, debugger |
| `ISSUES.md` — the project's issue list (bugs, enhancements, debt), ranked; open rows only | backlog, template `core/ISSUES.md` | qa (triage, test, tidy, an item's final qa run, which also removes closed rows); pm sets only `Priority` and the order (triage); the orchestrator sets only `item` and `in-progress` when an item starts from a row |
| `test-env.md` — how to reach a test state: accounts (no secrets), saved session paths, deep links, seeds | setup, template `core/test-env.md` | qa; developer and debugger read it |
| `archive/<slug>/` — files of a closed item; agents never read it unless a brief names it | — | orchestrator |

**Board audit** — `node ${CLAUDE_PLUGIN_ROOT}/tools/team-state.mjs audit .team` (read-only) lists what the views still show of closed work: a `TASKS.md` section or open risk of a closed item, a sprint past its end, closed or orphan `ISSUES.md` rows, rows naming a closed item, a hand-written `STATE.md`, a `done` item whose close was cut off, an item untouched 14 days, a board row over 300 characters. It runs at an item's close (the hook prints it when the item is set `done`), a resume (`run`) and each `standup`; its owners clean up in `standup tidy`.

**Ticket check** — saving `TASKS.md` (or an item with `tickets`) prints the plan rules it breaks to the writer (`team-state.mjs tickets .team`: ids, owner role, files, ACs, estimate, dependencies exist, no cycle, no file overlap or dependency inside one parallel group); it never blocks.

**Closing by hook** — no review step: an item set `done` → the hook sets its tickets `done` and its `ISSUES.md` rows (Item = the slug) `fixed`. A fix outside the team names its issue ID anywhere in the commit subject (`fix(chat): drop stale socket (I86)`): after a `git commit` in Claude, and at session start for commits made elsewhere (since the hash in `.team/.last-commit`; first scan: 90 days), an open row matching `\bI<n>\b` becomes `fixed <hash>` and the hook prints `I<n> closed by <hash>`. Reopen = qa sets it back to `open`. A commit without the ID is not seen (no diff guessing); requiring IDs in commits is the project's policy.

Evidence (test output, repro steps, round details) lives in handoffs and test files, never in a `.team/` document.

## Item state

`.team/items/<slug>.json`, written only by the orchestrating session. Each save regenerates `STATE.md` (hook). Check it after each write: `node ${CLAUDE_PLUGIN_ROOT}/tools/team-state.mjs check <file>`.

```json
{ "v": 1, "slug": "fix-discount", "key": "CART", "title": "Fix full discount total", "pipeline": "fix",
  "tier": "T1", "step": "qa", "status": "running", "next": "Retest F1", "round": 1,
  "findings": [{ "id": "F1", "title": "Full discount adds one cent", "by": "qa", "severity": "major",
    "blocking": true, "status": "fixed", "test": "test/cart.test.js::100% off is 0", "file": "src/cart.js" }],
  "verdicts": { "qa": "FAIL · r0" }, "questions": [], "decisions": [], "notes": [] }
```
Optional: `area` (the module in capitals, `STORE`; default the slug's first word; STATE.md shows `[AREA] [FEATURE]`); `ticket` (a `fix` on a board ticket, `CART-T3`); `tickets` (`[{id, status}]`, an item with tickets on `TASKS.md`, below); `files`, `reopened`, `detail`, `owner` (a ticket) on a finding; `questions` `{q, options}`; `decisions` `{date, by, text}`.

- `title` ≤8 words / 60 characters, verb + object, stored once; elsewhere the bare ID. `next` ≤30 words. `detail` ≤40 words. `notes` ≤5.
- `status`: `running`, `waiting-for-user`, `blocked`, `paused`, `done`.
- `tickets` — live status, shown in `STATE.md`; `TASKS.md` holds only the plan. Set after the build and each gate round, from the findings: not built → `todo`; built, or holds an open or reopened blocking finding (its `owner`, else the ticket whose Files hold its `file`) → `doing`; a stuck finding at the cap or stalled → `blocked`; the item set `done` → the hook sets every ticket `done`.
- Closed item → move its spec files to `archive/<slug>/` and delete its JSON. A project whose CLAUDE.md/AGENTS.md says closed work is deleted from `.team/`: the `close-item` mode line adds `Delete the item's section; no Closed items line.`, and the spec and report files are deleted instead of archived.
- An older project (hand-written `STATE.md` with § QA-Fix state, `reports/<slug>/findings.md`): `node ${CLAUDE_PLUGIN_ROOT}/tools/team-state.mjs migrate .team` (dry run), then `--write`: one item per open row, `CART-B3` → `F3`, old files kept in `archive/`.

## Worktree sessions

- `.team/` untracked (gitignored) → link it, never copy back and forth: `ln -s <main checkout>/.team <worktree>/.team` before the first brief; briefs name `.team/` paths through the link. Writes through the link refused → use the worktree's own `.team/` and give the user the exact `cp` back at the close. `.team/` tracked → the worktree's copy rides on its branch.
- One item, one owning session: only the session that opened `items/<slug>.json` writes it; another session reads it and works on its own item.
- Branch name `<type>/<slug>` (`feat/`, `fix/`, `docs/`, `chore/`), the item's slug.

## Spec rules

In `specialist-rules` (preloaded into every specialist); compaction checks them in code. Feedback during the loop is a finding in the item, not a spec edit.

## Compaction

At a milestone close, and to migrate a `.team/` over budget: the owner rewrites each file to its current truth; an independent read-only agent compares it with the git version and the code; `node ${CLAUDE_PLUGIN_ROOT}/tools/team-state.mjs words <file>` checks words after ≤ before, each file ≤4,000 words, lines ≤300, no revision headings; at most 3 rounds. `ISSUES.md` (owner qa) drops its closed rows there.

## IDs people can read

Item **key**: 2–6 capitals or digits from the slug (`cart-checkout` → `CART`), in the item and its TASKS.md heading; it never changes. People read an item as its label `[AREA] [FEATURE]` (`[CART] [CHECKOUT]`; `area` defaults to the slug's first word): use it in reports and questions, the slug only for files. Tickets `CART-T1`, milestones `CART-M1` (pm); ACs `CART-AC1`, edge cases `CART-E1`, decisions `CART-D1` (ba, designer, architect); findings `F1` in the item (`CART#F1` elsewhere); `BR-1`, `G-1` in PRODUCT.md. To the user, an ID comes with its short title once per line: `F3 (save fails on second click)`. Old IDs (`T-1`, `AC1`…): `node ${CLAUDE_PLUGIN_ROOT}/skills/run-kit/scripts/migrate-ids.mjs <project>`.
