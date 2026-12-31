#!/bin/bash
# npm run test:logins: the tests of the logins file in a container without a network, whose Node has an Argon2 of
# its own. Once as they are and once with the address and undefined-behaviour sanitizers, side by side.
set -euo pipefail
root=$(cd "$(dirname "$0")/../../.." && pwd)
run() {
  docker run --rm --init --network none --user "$(id -u)" --env HOME=/tmp --env "ISAAC_SANITIZE=$1" \
    --volume "$root:/app:ro" --workdir /app isaac-linux-screen:1 \
    bash -c 'node --test --test-reporter=spec test/isaac/logins/*.test.js'
}
run 0 &
plain=$!
failed=0
run 1 || failed=1
wait $plain || failed=1
exit $failed
