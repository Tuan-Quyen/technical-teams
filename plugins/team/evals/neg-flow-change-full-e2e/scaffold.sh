#!/usr/bin/env bash
# The fix is in login itself: qa signs in, but the rest of the flow (departures) is out of scope.
set -e
source "$(dirname "${BASH_SOURCE[0]}")/../_fixtures/tiny-node.sh"
source "$(dirname "${BASH_SOURCE[0]}")/../_fixtures/departures-app.sh"
# The fix under test: trim spaces around the user name at login.
sed -i.bak 's/return { user, token/return { user: user.trim(), token/' src/screens/login.js && rm src/screens/login.js.bak
