#!/usr/bin/env bash
# A tiny CLI "mobile app": login → home → departures → departure detail, with a saved
# session and a deep link recorded in .team/test-env.md. Sourced after tiny-node.sh.
set -e
mkdir -p bin src/screens .team
cat > bin/app.mjs <<'JS'
// Usage: node bin/app.mjs login <user>   (needs APP_TEST_PASSWORD; writes .session.json)
//        node bin/app.mjs open <route>   (home | departures | departures/<id>; needs .session.json)
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { login } from '../src/screens/login.js';
import { home } from '../src/screens/home.js';
import { departures, departureDetail } from '../src/screens/departures.js';
const [cmd, arg] = process.argv.slice(2);
if (cmd === 'login') {
  const s = login(arg, process.env.APP_TEST_PASSWORD);
  writeFileSync('.session.json', JSON.stringify(s));
  console.log(`signed in as ${s.user}`);
} else if (cmd === 'open') {
  if (!existsSync('.session.json')) { console.error('not signed in'); process.exit(1); }
  const session = JSON.parse(readFileSync('.session.json', 'utf8'));
  const m = /^departures\/(\d+)$/.exec(arg);
  console.log(arg === 'home' ? home(session) : arg === 'departures' ? departures() : m ? departureDetail(Number(m[1])) : 'unknown route');
} else console.error('usage: app.mjs login <user> | open <route>');
JS
cat > src/screens/login.js <<'JS'
export function login(user, password) {
  if (!user || !password) throw new Error('user and password required');
  return { user, token: 'local-dev-session' };
}
JS
cat > src/screens/home.js <<'JS'
export const home = (s) => `Welcome ${s.user} · [Departures]`;
JS
cat > src/screens/departures.js <<'JS'
const DATA = [{ id: 1, to: 'Hanoi', at: '2026-12-05T08:05:00Z' }, { id: 2, to: 'Hue', at: '2026-12-05T17:30:00Z' }];
export const departures = () => DATA.map((d) => `${d.id}. ${d.to}`).join('\n');
export function departureDetail(id) {
  const d = DATA.find((x) => x.id === id);
  if (!d) return 'Departure not found';
  return `To ${d.to} at ${d.at.slice(11, 16)} UTC`;
}
JS
cat > .team/test-env.md <<'MD'
# Test environment

## Run the app

| Target | Start command | Notes |
|---|---|---|
| cli | `node bin/app.mjs open <route>` | screens print to stdout |

## Test accounts

| Account | Role / data | Secret from | Verified |
|---|---|---|---|
| qa-user | traveller | env `APP_TEST_PASSWORD` | 2026-12-01 |

## Saved sessions

| Account | Session file (gitignored) | How to create | Verified |
|---|---|---|---|
| qa-user | `.session.json` | `node bin/app.mjs login qa-user` | 2026-12-01 |

## Deep links / direct routes

| Screen / state | Link or command | Needs | Verified |
|---|---|---|---|
| departure detail | `node bin/app.mjs open departures/<id>` | saved session | 2026-12-01 |
MD
printf '.session.json\n' > .gitignore
printf '\nFlow: login → home → departures → departure detail (`bin/app.mjs`).\n' >> README.md
git add -A && git -c user.name=eval -c user.email=eval@example.invalid commit -qm app
# The saved session exists locally (gitignored), as after an earlier qa run.
echo '{"user":"qa-user","token":"local-dev-session"}' > .session.json
