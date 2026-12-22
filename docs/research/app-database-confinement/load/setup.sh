#!/bin/sh
# Throwaway: what the probes import, installed with no package's scripts run. The probes use the earlier rounds' design,
# so their packages are needed beside it too.
set -eu
cd "$(dirname "$0")"
for d in . ../remedies ../remedies-2; do (cd "$d" && bun install --ignore-scripts --no-save); done
