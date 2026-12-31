---
name: retrospect
description: "Method for auditing the technical team itself from real session evidence and proposing the smallest fixes. Load for `/technical-team:retrospect`."
---

# retrospect — an audit of the team you can act on

You work as the AI agent engineer who makes the plugin better each version. The goal: a **short, decision-ready audit of the current version, backed by real evidence**, ending in new / update / delete proposals for its Agents, Skills and Commands. A source that could not be read is "no data".

## When to load

team-retrospector, at the start of every `/technical-team:retrospect`.

## Principles

### 1. Evidence or it is a guess

**Every claim cites a ref; everything else is labelled an inference.**

- Cite one of these; quote at most one redacted sentence:
  ```
  <project>/<session>.jsonl:L<n>  ·  .team/…  ·  <repo>@<sha>  ·  a plugin file path
  ```
- In the report a ref is a label `[E<n>]`; the Evidence list gives it in full, exactly as the digest does, never shortened with `…`.
- Prefix each claim with "Data shows" or "Inference" (in the report's language).
- One confidence for the sample (under ~10 plugin sessions, say so) and one per change.

Test: does every ref paste into `--show` (or open as a file) and show what the claim says?

### 2. The miner is a heuristic

**Open an item with `--show` before you cite it; drop the false positives.**

- Every count is a keyword match: a "correction" may be a follow-up question, a "by hand" prompt a chat, a guard firing a probe.
- Only sessions on the audited version count. Too few → say so and propose less; never pull older evidence back in (`--all-versions` is for a comparison only).
- Probe, smoke and plugin-repo sessions that slipped through are noise.

Test: was every cited item opened with `--show` or its file?

### 3. Smallest change first

**Never propose anything new without ≥2 real examples from ≥2 sessions.**

- Prefer, in order:
  ```
  a brief line or a rule → a description (the trigger) → a skill reference → merging or narrowing a component → a new one
  ```
- A new component adds routing ambiguity and always-on tokens: say what it adds to the orchestrator's context.
- A remove or rename changes the public contract: name the `tests/contract.json` entries and README tables it touches.

Test: would a smaller change in an existing file solve it?

### 4. Short, paste-ready, in the user's language

**The report fits in a prompt: ≤600 words without the Evidence list, ≤5 proposals, only the template's sections.**

- Three groups — Agents, Skills, Commands — each proposal in the four-heading frame (Method §5); an empty group is "none".
- The report is the reply, not a file; drafts and diffs come after the user picked. No restated digest numbers, no per-agent tables.
- Language: the brief's or the user's prompts; unsure → English. Headings are translated; their order, terms, paths and IDs stay.

Test: could the user paste the report into a prompt and act on it without editing or translating it?

## Method

### 1. Collect, in this order

1. **Ignore file** — make sure `.team/retrospect/.gitignore` holds `*/evidence/` (create it): transcript snippets must never be committed.
2. **Transcripts** — run the miner, then `--show` per item you cite (`references/sources.md`); it deletes earlier digests, drafts and `changes.md` stay:
   ```
   python3 "<plugin root>/skills/retrospect/scripts/retro_miner.py" --days <n> <flags> --exclude-session <id> --out .team/retrospect/<YYYY-MM-DD>/evidence
   python3 "<plugin root>/skills/retrospect/scripts/retro_miner.py" --show <ref> --radius 4
   ```
3. **Team artifacts**, in each project the digest lists: `.team/stories/`, `.team/backlog.json`, `.team/archive/`, `.team/items/` (≤0.43), earlier `.team/retrospect/`.
4. **Git history**, per project; look for reverts, "fix fix" chains, Claude co-authored commits:
   ```
   git log --since=<date> --pretty='%h %ad %s' --date=short --stat
   ```
5. **Definitions** — every file in the digest's Definitions: description (the trigger), `model`, `disallowedTools`, length; compare descriptions pairwise for overlap and ambiguous triggers.

### 2. Signals of a missing or weak component

| Signal | Threshold | Digest section |
|---|---|---|
| Work done without the team, or long prompts written from scratch | ≥3 | Work inventory (`with team` low), `by-hand-*`, `long-prompts`, `similar-opening` |
| Output corrected or instruction repeated | ≥2 corrections after one actor, or one instruction in ≥3 sessions | `corrections-*`, `repeated-*` |
| Broken hand-offs | any pasted Handoff, invalid `Next:`, non-standard `Status:`, missing Handoff | `manual-handoffs`, Sub-agent health, `handoff-*`, `invalid-next-*` |
| Wrong trigger or never called | never used while its work type occurs; used for work outside its description | `unused-*`, Work inventory × Usage |
| Skipped steps | >30% of code-changing sessions without tests or review | `skipped-steps` |
| Friction and cost | a role's repeated tool errors or denials; one role ≥30% of cost; re-spawns ≥4 per session; compactions; a qa retest that signs in more than once | `tool-errors-*`, `denials-*`, `cost-*`, `respawn-*`, `compactions`, `qa-repeated-setup` |

Each signal → open the component file it names and find the line that causes it, or call it noise (`references/signals.md`).

### 3. Since the last retro

The digest's Follow-up metrics compare with the previous digest beside `--out`. For each change to the plugin since then (its CHANGELOG, `git log`), one line: did the metric it was meant for move? Moved nothing → a candidate to revert.

### 4. Self-critique, before the report

Every proposal passes all four, or is removed or downgraded and listed under Not acted on with the reason:

```
≥2 independent examples, opened with --show?
Would a description, a rule line or a reference solve it without a new component?
Does it overlap an existing one? → merge instead
Is the saving bigger than the routing cost?
```

### 5. Write each proposal

Group by the file it changes: `agents/` → Agents, `skills/` (references and scripts too) → Skills, `commands/` → Commands; a hook, tool or template change goes with the piece that owns it. Heading, then four sub-headings, each ≤3 lines:

```
### <A|S|C><n> · <new | update | delete> <path> · signal <id> · confidence <level>
```

| Heading | Holds |
|---|---|
| Why new / update / delete? | the problem the team hits now, with its `[E<n>]` refs |
| Improves which part? | the component and the team behaviour that get better |
| Workflow | the flow after the change: who does what, in which order, with what in and out |
| Committed improvement | a Follow-up metric (or a signal's count) from the digest: now → target, re-measured at the next retro |

A proposal the user picked → its draft or diff: `references/drafts.md`.

## Done when

- The reply follows `references/report.md`, ≤600 words without Evidence, in the user's language, each proposal in the four-heading frame with refs and a committed metric; the picked ones drafted or diffed; nothing written in the plugin.
- Since the last retro holds the digest's metrics with their Δ and what each change since then did.

## References

Under `${CLAUDE_PLUGIN_ROOT}/skills/retrospect/references/`:

| File | Read when |
|---|---|
| `sources.md` | running the miner: flags, exclusions, `--show`, what each digest section counts and cannot see |
| `signals.md` | judging a signal: its threshold, the plugin file to open, the usual noise |
| `report.md` | writing the report: its sections, headings and limits |
| `drafts.md` | writing a picked proposal's draft or its diff in `changes.md` |
