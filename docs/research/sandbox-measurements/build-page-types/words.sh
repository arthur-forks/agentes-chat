#!/bin/sh
# words.sh   Inside the image: everything that is not a timing. The forms of defineApp, the mistakes and the compiler's
# words, the silent traps, the retired names. Each goes to its own file in /out; a script that fails fails this one.
cd /bench || exit 1; code=0; export JOBS=${JOBS:-4}
TSC=$(ls -d /app/node_modules/.bun/@typescript+typescript-linux-*/node_modules/@typescript/typescript-linux-*/lib/tsc | grep -v musl | head -1); export TSC
sh lay.sh "$LAY" || exit 1
go() { out=$1; shift; "$@" > "/out/$out" 2>&1 || { code=1; echo "FAILED: $out"; tail -5 "/out/$out"; }; sed -i "s|$LAY/||g; s|\(\.\./\)*node_modules/||g" "/out/$out"; echo "$out: $(tail -1 "/out/$out" | cut -c1-200)"; }
go forms.txt sh check-forms.sh
go messages-written-first-hooks.txt bun cases.ts written plain line
go messages-written.txt bun cases.ts written named line
go messages-written-pretty.txt bun cases.ts written named pretty
go messages-inferred.txt bun cases.ts inferred named line
go pitfalls.txt bun pitfalls.ts
go retired-names.txt bun deprecated.ts
exit $code
