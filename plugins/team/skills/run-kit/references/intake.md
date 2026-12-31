# run-kit §2 · Intake

> Used by: the orchestrating session · Read when: a request to change code or behaviour, before its pipeline is picked

You do not know the scope yet: guess neither the size, the kind of work nor how many questions it needs.

## The loop

1. **Look first** — read the request, its issue (`desc`, `accept`, `files`), the code it touches and the `.team/archive/<KEY>.md` specs that cover it (what the product does now).
2. **Draft the contract**:
   ```
   contract.scope   what will be done, ≤40 words
   contract.accept  path::name, or a check the user can see
                    a fix: the regression test of the symptom the user sees, never of a guessed cause
                    nothing that needs CI, a machine or an account the user does not have
   contract.out     what will not be done, ≥1 line: something next to the request that someone could expect, never a filler
   ```
3. **Find the gaps** — only what you could not find yourself and whose answers lead to different work; never what the code, the docs or an earlier answer says, nor a bug's cause (the debugger's).
4. **Ask one** — the gap that moves the scope most, with options and your recommendation. No gap → ask nothing.
5. **Redraft** — then back to 3.

## Stop

- Nothing in the three lines is guessed → done; they go into the plan the user sees, for one go (run-kit § The flow 1–2).
- Small points left → assumptions under the lines and in the story's `notes`. The user's answers → `decisions`.
- Still unclear after 5 questions → stop asking: say what is unclear, propose a split or a spec by ba first.
- `new` → ba asks (its step 1); a milestone's contract comes from its spec.
- A document's own questions → its owner's intake (specialist-rules *Intake, draft, proceed*), never here.

## After it

- Pick the pipeline and the route from the contract. Another command fits better → say so in one line and switch.

## The contract changes after the go

The user changes their mind, or the build shows the contract was wrong:

1. Stop the builders it touches; their finished work stays in the tree.
2. Settle the change: clear as said → you write it; a new question → ba (its Work 5); no story file → `contract` and the chat are enough.
3. Show it once: ACs added, changed, removed · the parts, tickets and tests they touch. Wait for the go.
4. Write in this order (the hook refuses a builder while a part says `recheck`):
   ```
   ## Spec, ## Decisions
     → `recheck` in Approved: for a Design or Screens it touches
     → contract.accept, contract.out, the tickets
   ```
5. Clear each `recheck`: still right → its date back; one line to change → you; a new choice → architect or designer.

Beyond the story's goals → a new story, or the user's word that it belongs here.
