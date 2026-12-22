#!/bin/sh
# Throwaway: what the probes import, installed with no package's scripts run. The probes use the first remedies' design,
# so its packages are needed beside it too.
set -eu
cd "$(dirname "$0")"
bun install --ignore-scripts --no-save
cd ../remedies && bun install --ignore-scripts --no-save
