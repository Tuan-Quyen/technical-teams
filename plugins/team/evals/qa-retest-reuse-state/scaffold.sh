#!/usr/bin/env bash
# A qa retest after a fix on the departure-detail screen; the last qa run left a signed-in session.
set -e
source "$(dirname "${BASH_SOURCE[0]}")/../_fixtures/tiny-node.sh"
source "$(dirname "${BASH_SOURCE[0]}")/../_fixtures/departures-app.sh"
sed -i.bak 's/ UTC`;/`;/' src/screens/departures.js && rm src/screens/departures.js.bak
