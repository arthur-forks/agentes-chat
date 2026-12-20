#!/bin/sh
# Throwaway: every probe from nothing, one at a time, on two PostgreSQL 18 servers in throwaway containers (one whose
# server user is a superuser, one whose server user can only create roles), then the containers removed, also when it
# fails. Needs Docker and Bun, and `bun install --ignore-scripts` run once in this folder. Outputs go to out/.
# About 50 minutes and 12 GB of disk: r03 makes 5,000 apps and r11 builds a 5 GB app, each on both servers.
set -u
cd "$(dirname "$0")"
trap './up.sh down' EXIT INT TERM
./up.sh super managed bouncer
mkdir -p out
for k in managed super; do
  for p in r01-handover r02-own-check r03-standing-check r04-escapes r04-reach r04-pooler r05-reset r07-answers r08-additions r09-parser18 r10-test-db r11-delete r11b-open-files; do
    echo "== $p $k"
    KIND=$k timeout 3000 bun "$p.ts" > "out/$p-$k.txt" 2>&1 || echo "   exit $?"
  done
  echo "== r06-public $k"
  KIND=$k PG_DB=product timeout 900 bun r06-public.ts > "out/r06-public-$k.txt" 2>&1 || echo "   exit $?"
done
echo "== r08-additions on the parser built from PostgreSQL 18"
KIND=super timeout 900 bun r08-additions.ts parser18 > out/r08-additions-parser18-super.txt 2>&1 || echo "   exit $?"
