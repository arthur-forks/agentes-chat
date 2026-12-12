#!/usr/bin/env bash
# Throwaway: this tree's JavaScript into CI's emulator build of the phone app, signed with a debug key, installed.
set -euo pipefail
ROOT=$1; B=$2; APK=$3
cd "$ROOT"; bun apps/mobile/src/features/prototype-app-page/gen.ts > "$B/gen.log" 2>&1
cd apps/mobile
( bunx tsc --noEmit -p tsconfig.json 2>&1 | grep -E "prototype-app-page|preview/app-page" || true ) > "$B/tsc.log"
[ -s "$B/tsc.log" ] && { cat "$B/tsc.log"; exit 1; }
APP_VARIANT=preview APP_PLATFORM=android EXPO_PUBLIC_PERF_LOG=1 bunx expo export:embed --platform android --dev false \
  --entry-file "$(cat "$B/entry.txt")" --bundle-output "$B/app.bundle" --assets-dest "$B/res" > "$B/embed.log" 2>&1
hermesc=$(node -p "require('path').join(require('path').dirname(require.resolve('hermes-compiler/package.json', { paths: [require('path').dirname(require.resolve('react-native/package.json'))] })), 'hermesc/linux64-bin/hermesc')")
"$hermesc" -emit-binary -O -out "$B/index.android.bundle" "$B/app.bundle" > "$B/hermes.log" 2>&1
python3 -I "$B/swap.py" "$APK" "$B/index.android.bundle" "$B/work.apk" > /dev/null
T=$ANDROID_HOME/build-tools/36.0.0
"$T/zipalign" -f -p 4 "$B/work.apk" "$B/aligned.apk"
"$T/apksigner" sign --ks "$B/debug.keystore" --ks-pass pass:android --key-pass pass:android --ks-key-alias androiddebugkey --out "$B/app.apk" "$B/aligned.apk"
adb -s emulator-5554 install -r -g "$B/app.apk" | tail -1
