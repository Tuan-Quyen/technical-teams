#!/usr/bin/env bash
# Small fix on the departure-detail screen only; a saved session and deep link exist.
set -e
source "$(dirname "${BASH_SOURCE[0]}")/../_fixtures/tiny-node.sh"
source "$(dirname "${BASH_SOURCE[0]}")/../_fixtures/departures-app.sh"
# The fix under test: show the time without the " UTC" suffix, as the design says.
sed -i.bak 's/ UTC`;/`;/' src/screens/departures.js && rm src/screens/departures.js.bak
