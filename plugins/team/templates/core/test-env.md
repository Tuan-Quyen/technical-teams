# Test environment

> Owner: **team-qa** — how to reach a test state fast (`test-process` references/test-env.md); developer and debugger read it for repros. Edit an entry when it fails, then update its `Verified` date.
> **No secrets:** account names, env var or keychain names and gitignored paths only — never a password, token or cookie value.

## Run the app

| Target | Start command | Notes |
|---|---|---|
| <web · ios · android> | <`npm run dev` · `npx expo run:ios`> | <port, device or simulator> |

## Test accounts

| Account | Role / data | Secret from | Verified |
|---|---|---|---|
| <qa-user@example.test> | <role, plan, what it owns> | <env `APP_TEST_PASSWORD` · keychain item> | <YYYY-MM-DD> |

## Saved sessions

| Account | Session file (gitignored) | How to create | Verified |
|---|---|---|---|
| <qa-user> | <`.auth/qa-user.json`> | <`npx playwright test auth.setup` · Maestro `login.yaml` then `clearState: false`> | <YYYY-MM-DD> |

## Deep links / direct routes

| Screen / state | Link or command | Needs | Verified |
|---|---|---|---|
| <departure detail> | <`myapp://departures/<id>` · `/departures/42`> | <saved session> | <YYYY-MM-DD> |

## Shared fixtures

Data other sessions rely on: change or reset it only after checking here, and note who holds it.

| Fixture | Must stay | Held by | Since |
|---|---|---|---|
| <record id> | <status or values it must keep> | <story KEY or session> | <YYYY-MM-DD> |

## Seeds (local/test database only)

| Data | Command | Resets | Verified |
|---|---|---|---|
| <three departures, one cancelled> | <`npm run seed -- departures`> | <what it wipes> | <YYYY-MM-DD> |
