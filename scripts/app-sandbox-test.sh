#!/usr/bin/env bash
# The App sandbox's real service, attacked and stopped (ADR 0402): what the unit suite's fake cannot prove. Starts the
# service as docker-compose.yml does, on that file's own networks, with stand-ins for the app and Postgres
# (apps/server/test/app-sandbox/compose.yml), and leaves nothing behind. Linux with Docker, after `bun install`.
#
#   scripts/app-sandbox-test.sh             as this kernel has it
#   scripts/app-sandbox-test.sh 4           with no more of Landlock than its version 4, as on Linux 6.7
#   scripts/app-sandbox-test.sh limits 1g    what one app may hold and compute, in a container of 1 GB
#   scripts/app-sandbox-test.sh together 1g  what all of them may hold together
#   scripts/app-sandbox-test.sh lasting 2g   what takes five minutes to happen
#   scripts/app-sandbox-test.sh build 2g     builds of Versions: their stages closed, their memory and its wait, and what
#                                            an app's code gets of Node, beside Node itself
#   scripts/app-sandbox-test.sh files 2g     files of 256 MiB that apps keep, on a folder and on a bucket, and who holds
#                                            how much of them
#   scripts/app-sandbox-test.sh listeners 2g Listeners: what one hears and says, a busy one, a loop in one, and many beside
#                                            all the calls an app may have in flight; and two servers, each with an App
#                                            sandbox of its own, that want the same keys
#   scripts/app-sandbox-test.sh sockets 2g   sockets to an outside service (ADR 0408): each closing read from both ends, and
#                                            hostile apps and a hostile service beside another workspace's socket; and a
#                                            certificate shown to a service and signed with
#   scripts/app-sandbox-test.sh standing 2g  a hold, a suspension and an App hold that land on work in flight (ADR 0414)
#   scripts/app-sandbox-test.sh trying 2g    tests of a Version on data of its own, beside the live one, and
#                                            what failed named by the line of the source (ADR 0412)
#   scripts/app-sandbox-test.sh inbox 2g     by hand alone: the WhatsApp inbox of docs/examples, built and called, by
#                                            Meta's API and by a phone
#   scripts/app-sandbox-test.sh brain 2g     by hand alone: the second brain of docs/examples, its nights and its answers
#   scripts/app-sandbox-test.sh month 2g     by hand alone: the monthly documents of docs/examples, a whole month of 300
#                                            clients whose portals fail, in about 35 minutes; with MONTH_CLIENTS=24
#                                            before it, in 3
#   scripts/app-sandbox-test.sh libraries 2g by hand alone: real npm packages, from the public registry (libraries.ts)
#
# What follows a container's memory goes to `bun test` (`-t "a loop"`), or says which libraries.
set -euo pipefail
cd "$(dirname "$0")/.."

tests=apps/server/test/app-sandbox
base=$(sed -n 's/^FROM \(oven\/bun:[^ ]*\).*/\1/p' Dockerfile)
fetches=$(sed -n 's/.*BUN_CONFIG_MAX_HTTP_REQUESTS=\([0-9]*\).*/\1/p' Dockerfile)
built=$(mktemp -d)
builder="agentes-app-launcher:test-$$"

files=(-f docker-compose.yml -f "$tests/compose.yml")
suite=""
AGENTES_MEMORY=1g
beside=()
# Set, it holds the tests of the limits to that version too.
export LANDLOCK_ABI=${LANDLOCK_ABI:-99}
case ${1:-} in
  "") ;;
  limits | together | lasting | build | files | listeners | sockets | standing | trying | inbox | brain | month | libraries)
    suite=$1
    export APP_SANDBOX_MEMORY=${2:?how much memory: 1g or 2g}
    files+=(-f "$tests/limits.yml")
    run=(test "./$tests/$suite.test.ts")
    if [ "$suite" = build ]; then
      export BUILD_WAIT_MS=8000
      run+=("./$tests/node.test.ts")
    elif [ "$suite" = libraries ]; then
      run=("./$tests/libraries.ts")
    elif [ "$suite" = listeners ]; then
      # Its tests of the engine each have a database in memory.
      AGENTES_MEMORY=3g
    elif [ "$suite" = sockets ]; then
      # The server's relay and the service it dials, with a database in memory for each test.
      AGENTES_MEMORY=3g
      run=(test --timeout 60000 "./$tests/sockets.test.ts" ./packages/engine/test/workspace-app-certificates.test.ts)
    elif [ "$suite" = standing ]; then
      # The tests' own container holds a PGlite for each of them.
      AGENTES_MEMORY=2g
      run=(test --timeout 60000 ./packages/engine/test/workspace-app-suspended.test.ts
        ./packages/engine/test/workspace-app-standing.test.ts ./packages/engine/test/workspace-app-held.test.ts)
    elif [ "$suite" = trying ]; then
      run=(test --timeout 60000 ./packages/engine/test/workspace-app-test-runs.test.ts
        ./packages/engine/test/workspace-app-test-rules.test.ts ./packages/engine/test/workspace-app-test-hostile.test.ts
        ./packages/engine/test/workspace-app-in-source.test.ts)
      AGENTES_MEMORY=4g
    elif [ "$suite" = inbox ]; then
      run=(test --timeout 60000 ./packages/engine/test/whatsapp-inbox.test.ts
        ./packages/engine/test/whatsapp-inbox-media.test.ts ./packages/engine/test/whatsapp-phone.test.ts
        ./packages/engine/test/whatsapp-phone-cuts.test.ts ./packages/engine/test/whatsapp-drafts.test.ts)
      # Each of its tests has a database of its own in the tests' process.
      AGENTES_MEMORY=4g
    elif [ "$suite" = brain ]; then
      run=(test --timeout 60000 ./packages/engine/test/second-brain.test.ts)
      AGENTES_MEMORY=4g
    elif [ "$suite" = month ]; then
      run=(test ./packages/engine/test/regulatory-process-month.test.ts)
      AGENTES_MEMORY=2500m
      POSTGRES_IMAGE=$(sed -n 's/^ *image: \(pgvector\/pgvector:[^ ]*\).*/\1/p' docker-compose.yml | head -1)
      export POSTGRES_IMAGE
      files+=(-f "$tests/month.yml")
    fi
    if [ "$suite" = build ] || [ "$suite" = libraries ]; then
      files+=(-f "$tests/node.yml")
      beside=(node)
    fi
    if [ "$suite" = files ]; then
      files+=(-f "$tests/files.yml")
      beside=(outside)
    fi
    shift 2
    ;;
  *)
    LANDLOCK_ABI=$1
    files+=(-f "$tests/older-kernel.yml")
    ;;
esac
# docker-compose.yml asks for these; the canary is what the App sandbox must not get from the server's .env.
printf 'POSTGRES_PASSWORD=stand-in\nCANARY=of-the-server\n' > "$built/.env"
export CHECKOUT=$PWD BUILT=$built AGENTES_IMAGE=$base FETCHES=$fetches COMPOSE_PROFILES=apps AGENTES_MEMORY
project=${APP_SANDBOX_TEST_PROJECT:-agentes-app-sandbox-$$}
compose() { docker compose --project-directory "$built" -p "$project" "${files[@]}" "$@"; }

finish() {
  status=$?
  if [ $status -ne 0 ]; then compose logs --no-color --tail 60 app-sandbox || true; fi
  compose down --volumes --timeout 2 > /dev/null 2>&1 || true
  docker image rm "$builder" > /dev/null 2>&1 || true
  rm -rf "$built"
}
trap finish EXIT

# The launcher as the image has it, and the attacker, by the same compiler.
docker build --quiet --target app-launcher -t "$builder" . > /dev/null
docker run --rm --memory 512m --memory-swap 512m --user "$(id -u):$(id -g)" -v "$PWD/$tests:/tests:ro" -v "$built:/built" "$builder" \
  sh -c 'cp /agentes-app-launcher /built/ && gcc -static -O2 -Wall -Wextra -Werror -o /built/attack /tests/attack.c'

# What the image does for the volume of builds, which this checkout's stand-in for it can't.
compose create app-sandbox 2> /dev/null
docker run --rm --memory 64m --memory-swap 64m -v "${project}_app-builds:/builds" "$base" chown bun:bun /builds
if [ "$suite" = files ]; then
  compose create agentes outside 2> /dev/null
  docker run --rm --memory 64m --memory-swap 64m -v "${project}_app-files:/a" -v "${project}_outside-files:/b" "$base" \
    chown bun:bun /a /b
fi
scale=1
if [ "$suite" = listeners ]; then scale=2; fi
compose up --detach --wait --scale "app-sandbox=$scale" app-sandbox agentes postgres "${beside[@]}"
address=$(docker inspect --format '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$(compose ps --quiet postgres)")
in_server() { compose exec -T -e APP_SANDBOX_TEST_URL=http://app-sandbox:3200 -e POSTGRES_ADDRESS="$address" agentes "$@"; }

compose exec -T agentes bun -e 'process.exit(process.env.CANARY === "of-the-server" ? 0 : 1)'
in_server bun -e 'console.log(await (await fetch("http://app-sandbox:3200/status")).text())'

if [ "$suite" = listeners ]; then
  # By their own names: the service's is either's.
  first="http://$project-app-sandbox-1:3200"
  in_server env APP_SANDBOX_LIMITS=1 APP_SANDBOX_TEST_URL="$first" bun "${run[@]}" "$@"
  in_server env APP_SANDBOX_TEST_URL="$first" APP_SANDBOX_OTHER_URL="http://$project-app-sandbox-2:3200" \
    bun test --timeout 60000 ./packages/engine/test/workspace-app-listeners.test.ts -t "^(one copy|a stop|a message) "
  exit
fi
if [ "$suite" = month ]; then
  in_server env MONTH_CLIENTS="${MONTH_CLIENTS:-300}" TEST_DATABASE_URL="postgres://agentes:stand-in@$address:5432/agentes" \
    bun "${run[@]}" "$@"
  exit
fi
if [ -n "$suite" ]; then
  in_server env APP_SANDBOX_LIMITS=1 bun "${run[@]}" "$@"
  exit
fi

# First the server's side, whose apps are then the ones attacked.
in_server bun test "./$tests/service.test.ts"
compose exec -T -e APP_SANDBOX_ATTACK="$LANDLOCK_ABI" -e POSTGRES_ADDRESS="$address" -w /app app-sandbox bun test "./$tests/attack.test.ts"

# An outage under a server that stays up.
in_server bun "$tests/outage.ts" > "$built/outage" 2>&1 &
caller=$!
asks() { for _ in $(seq 300); do grep -q "$1" "$built/outage" && return; sleep 0.2; done; cat "$built/outage"; return 1; }
asks "STOP IT"
compose stop --timeout 2 app-sandbox
asks "START IT"
compose start app-sandbox
wait "$caller" || { cat "$built/outage"; exit 1; }
cat "$built/outage"
