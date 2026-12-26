#!/usr/bin/env bash
# A certificate on a page (ADR 0411 §9), in the versions of Chrome that are named, and that a Visit's Chrome asks nobody but
# the app's sites for anything. Chrome documents neither the rule nor the store the first rests on, each version may bring
# something new to ask, and a computer's Chrome updates itself, so whoever upgrades one tries it here first:
#
#   scripts/visit-certificates-test.sh                       three channels, as they are today
#   scripts/visit-certificates-test.sh 156.0.8078.80 beta    these
#
# Each is Google's Chrome for Testing, kept in CHROMES (~/.cache/chrome-for-testing). It needs openssl, and certutil and
# pk12util (libnss3-tools). Linux on x64 alone.
set -euo pipefail
cd "$(dirname "$0")/.."

CHROMES="${CHROMES:-$HOME/.cache/chrome-for-testing}"
HOST=https://googlechromelabs.github.io/chrome-for-testing
for program in curl unzip openssl certutil pk12util; do
  command -v "$program" >/dev/null || { echo "$program is missing (curl, unzip, openssl, libnss3-tools)" >&2; exit 2; }
done
[ $# -gt 0 ] || set -- stable beta dev

failed=()
for asked in "$@"; do
  case "$asked" in
    stable | beta | dev | canary) version=$(curl -fsSL "$HOST/LATEST_RELEASE_${asked^^}") ;;
    *) version=$asked ;;
  esac
  [[ $version =~ ^[0-9]+(\.[0-9]+){3}$ ]] || { echo "$asked is no version of Chrome" >&2; exit 2; }
  dir="$CHROMES/$version"
  if [ ! -x "$dir/chrome-linux64/chrome" ]; then
    mkdir -p "$dir"
    curl -fsSL --retry 3 -o "$dir/chrome.zip" \
      "https://storage.googleapis.com/chrome-for-testing-public/$version/linux64/chrome-linux64.zip"
    unzip -q "$dir/chrome.zip" -d "$dir"
    rm "$dir/chrome.zip"
  fi
  echo "== Chrome $version"
  export CI=1 CHROME_BIN="$dir/chrome-linux64/chrome"
  { bun test apps/server/test/runner/visit-certificates.test.ts &&
    bun test apps/server/test/runner/visits.test.ts -t "Chrome asks nobody" &&
    bun test apps/server/test/runner/visits-app.test.ts -t "notices" &&
    bun test apps/server/test/runner/system-visits.test.ts -t "certificate"; } || failed+=("$version")
done
[ ${#failed[@]} -eq 0 ] || { echo "It failed on ${failed[*]}" >&2; exit 1; }
