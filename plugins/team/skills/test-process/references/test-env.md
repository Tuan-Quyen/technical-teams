# Test environment — set up once, start next to the change

> Used by: qa (owner of `.team/test-env.md`), developer, debugger · Read when: a live or E2E check or a repro needs the app in a state (signed in, on a screen, with data)

## Set up once per run

- Build the setup once — account, signed-in session, API token, fixtures — and reuse it for every check of the run and for later retests (the last qa Handoff's `Reusable state:`, the brief's `State:` line).
- Keep the app or browser signed in. Clear storage only when the AC is about first launch, sign-in or onboarding.
- API token: get it once, reuse it until a 401; never re-authenticate per check.
- A run that rebuilds everything says why. A retest rebuilds only the state the fix touched (the brief's `Rebuild:`).

## Reach the start state

Take the cheapest path that works; replay the UI to get there only when that path is what the AC tests (the changed screen is sign-in or navigation itself, or a `feature` E2E run, `SKILL.md` § Modes).

1. **Saved session** — Maestro `clearState: false`, a Playwright `storageState` file, a saved cookie or token file, in a gitignored path.
2. **Deep link / URL** — the changed screen with its params (`myapp://departures/42`, `/settings?tab=billing`, `adb shell am start -d …`, `xcrun simctl openurl …`).
3. **API call** — create or move the data through the app's own API with the reused token.
4. **The project's fixture or seed tool** — local/test database only, under its own approval rule (team-dba's rule; the project's CLAUDE.md/AGENTS.md).
5. **Network patch** — only for a state none of the above reaches: `data-patching.md`.

## Record once, reuse

- No `.team/test-env.md` or no entry for this need → work the setup out once, then add it there (template `core/test-env.md`).
- Next runs read it first; redo a step only when it fails (expired session, moved route, stale seed), then fix the entry and its `Verified` date.
- A session file path not in `.gitignore` → add it before saving the file.

## What counts as evidence

- Seeded, fetched or saved state only sets the stage. Assert on what the code under test produces from it, never on the data you just created or faked.
- A held key: the desktop app's browser pane sends single presses only, do not try it there. Use Playwright (a second `keyboard.down` of the same key without `up` is a real repeat), else dispatch `keydown` with `repeat: true`, say it was simulated, and name the one manual step left as not run.
- Patched data keeps its label and rule from `data-patching.md`: never alone a PASS.

## Secrets

Never write a password, token, OTP, cookie value or key in `.team/`, a test file or a Handoff. Record the account name, the env var or keychain item that holds the secret, and the gitignored path of the session file.
