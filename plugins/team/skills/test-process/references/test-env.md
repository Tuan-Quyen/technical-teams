# Test environment — set up once, start next to the change

> Used by: qa, developer, debugger · Read when: a live or E2E check or a repro needs the app in a state (signed in, on a screen, with data)

## Set up once per run

- Build the setup once (account, signed-in session, API token, fixtures); reuse it for every check and later retests (the brief's `State:` line).
- Keep the app or browser signed in. Clear storage only when the AC is about first launch, sign-in or onboarding.
- API token: get it once, reuse it until a 401.
- A retest rebuilds only the state the fix touched (the brief's `Rebuild:`); a run that rebuilds everything says why.

## Reach the start state

Take the first path that works; replay the UI only when that path is what the AC tests (sign-in or navigation itself, a `feature` E2E run):

```
1. Saved session    Maestro clearState: false · Playwright storageState · a saved cookie or token file, in a gitignored path
2. Deep link / URL  myapp://departures/42 · /settings?tab=billing · adb shell am start -d … · xcrun simctl openurl …
3. API call         create or move the data through the app's own API with the reused token
4. Fixture / seed   the project's tool; local/test database only, under its own approval rule (team-dba, CLAUDE.md/AGENTS.md)
5. Network patch    only for a state none of the above reaches: data-patching.md
```

## Record once, reuse

- How to run the app, the test account → `## Commands` in `.team/ARCHITECTURE.md`; wrong or missing there → say it in the Handoff, for architect; never write the file yourself.
- What this run set up (session file, deep link, fixture ids) → the Handoff's `Reusable state:`.
- A session file path not in `.gitignore` → add it before saving the file.

## What counts as evidence

- Seeded, fetched or saved state only sets the stage: assert on what the code under test produces from it, never on the data you created or faked.
- Patched data keeps its label and rule from `data-patching.md`: never alone a PASS.
- A held key (the desktop app's browser pane sends single presses only: do not try it there):
  ```
  Playwright  a second keyboard.down of the same key without up = a real repeat
  else        dispatch keydown with repeat: true, say it was simulated, name the one manual step left as not run
  ```

## Secrets

Never write a password, token, OTP, cookie value or key in `.team/`, a test file or a Handoff. Record the account name, the env var or keychain item that holds the secret, and the gitignored path of the session file.
