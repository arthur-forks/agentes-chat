#!/bin/sh
# check-forms.sh   Type-checks every form of defineApp in forms/ and prints what the compiler says, whole.
here=$(cd "$(dirname "$0")" && pwd); L=${LAY:-$here/work/lay}; TSC=${TSC:-$here/deps/node_modules/@typescript/typescript-linux-x64/lib/tsc}
rm -rf "$L/forms"; cp -R "$here/forms" "$L/forms"; cd "$L/forms" || exit 1
for f in one-inferred one-inferred-tools-first one-inferred-no-router one-itself one-written two two-router two-router-identity two-nested builder plain plain-mistakes; do
  x=""; [ -f $f.declared.ts ] && x=",\"$f.declared.ts\""
  echo "{\"compilerOptions\":{\"noEmit\":true,\"strict\":true,\"skipLibCheck\":true,\"target\":\"es2023\",\"module\":\"esnext\",\"moduleResolution\":\"bundler\",\"lib\":[\"es2023\",\"dom\"],\"types\":[\"node\"],\"isolatedModules\":true},\"files\":[\"$f.ts\"$x]}" > t.json
  echo "== $f"; "$TSC" -p t.json --singleThreaded --pretty false && echo "no error"
done
exit 0
