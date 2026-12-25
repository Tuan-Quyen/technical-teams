# run-kit §2 · Intake

> Used by: the orchestrating session · Read when: a request to change code or behaviour, before its pipeline is picked

You do not know the scope yet: guess neither the size, the kind of work nor how many questions it needs.

## The loop

1. **Look first** — read the request, the issue if there is one (`desc`, `accept`, `files`) and the code it touches. Draft the contract: `scope`, `accept`, `out`. `out` names what sits next to the request and someone could expect, never a filler.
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
- The build shows the contract was wrong → fix the contract, tell the user what changed, then go on; it grows beyond `scope` or into `out` → ask first.
