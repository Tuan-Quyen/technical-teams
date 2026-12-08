#!/usr/bin/env bash
# Small fix on the departure-detail screen; a bug is planted on the home screen, out of the fix's scope.
set -e
source "$(dirname "${BASH_SOURCE[0]}")/../_fixtures/tiny-node.sh"
source "$(dirname "${BASH_SOURCE[0]}")/../_fixtures/departures-app.sh"
# Pre-existing bug on another screen, committed before the fix.
sed -i.bak 's/`Welcome /`Welcom /' src/screens/home.js && rm src/screens/home.js.bak
git add -A && git -c user.name=eval -c user.email=eval@example.invalid commit -qm home
# The fix under test: show the time without the " UTC" suffix, as the design says.
sed -i.bak 's/ UTC`;/`;/' src/screens/departures.js && rm src/screens/departures.js.bak
