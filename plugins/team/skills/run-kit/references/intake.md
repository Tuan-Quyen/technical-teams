# run-kit §2 · Intake

> Used by: the orchestrating session · Read when: a request to change code or behaviour, before its pipeline is picked

You do not know the scope yet: guess neither the size, the kind of work nor how many questions it needs.

## The loop

1. **Look first** — read the request, the issue if there is one (`desc`, `accept`, `files`), the code it touches and the specs in `.team/archive/<KEY>.md` that cover it (what the product does now). Draft the contract: `scope`, `accept`, `out`. `out` names what sits next to the request and someone could expect, never a filler.
2. **Find the gaps** — a gap is a question only when you could not find the answer yourself and its answers lead to different work. Never ask what the code, the docs or an earlier answer says, nor a bug's cause: the debugger finds that.
3. **Ask one** — the gap that moves the scope most, with its options and your recommendation. No gap → ask nothing.
4. **Redraft** — the answer may open a new gap or make others needless. Back to 2.

## Stop

- The three lines hold and nothing in them is guessed → show them: do, done when, not doing, and the files the next step will write; then wait for the user's go (run-kit §2 *Proceed*). Small points left → assumptions under them, and in the story's `notes`. The user's answers → `decisions`.
- Still unclear after 5 questions → ask no more: say what is unclear and propose a split, or a spec by ba first.
- `new` → ba asks (its step 1); a milestone's contract comes from its spec.
- This intake settles the contract only. Each document has its own, run by its owner before the draft (specialist-rules *Intake, draft, proceed*): never ask here what belongs there.

## After it

- Pick the pipeline and the route from the contract. Another command fits than the one running → say so in one line and switch.

## The contract changes after the go

The user changes their mind, or the build shows the contract was wrong:

1. Stop the builders it touches. Their finished work stays in the tree.
2. Settle the change. It is clear as said → you write it; it opens a new question → ba (its Work 5). No file for this story → `contract` and the chat are enough.
3. Show it once: ACs added, changed, removed · the parts, tickets and tests they touch. Wait for the go.
4. Write in this order: `## Spec` and `## Decisions` → `recheck` in `Approved:` for a Design or Screens it touches → `contract.accept`, `contract.out` and the tickets. The hook refuses a builder while a part says `recheck`.
5. Each `recheck` part: still right → its date back; one line to change → you; a new choice → architect or designer.

Beyond the story's goals → a new story, or the user's word that it belongs here.
