#!/usr/bin/env bash
# PROTOTYPE, throwaway. Runs on the macOS runner: times the page, then drives it with XCUITest, on one iPhone simulator.
#   drive.sh <plain .app> <made-up workspace .app> <out folder>
set -uo pipefail
PLAIN=$1; PICTURES=$2; OUT=$3
# What this commit asks for: the whole run took place at c2d1a9e25d, and this is what it left open.
TESTS=${TESTS-"test04cObserverOff test04dObserverOff16 test04ePageFollows test08bBarLost test15DimScrim test16DimSystemBar test19PickFile"}
SKIP_TIMES=${SKIP_TIMES-1}; SKIP_VIEWER=${SKIP_VIEWER-1}
HERE=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$OUT"
WORK=$(mktemp -d) # what is still being written, never in the folder that is uploaded
BUNDLE=$(/usr/libexec/PlistBuddy -c "Print :CFBundleIdentifier" "$PLAIN/Info.plist")
UDID=$(xcrun simctl list devices available -j | python3 -c '
import json, sys
found = [(r, d["udid"]) for r, ds in json.load(sys.stdin)["devices"].items() if r.endswith("iOS-27-2") for d in ds if d["name"] == "iPhone 17"]
print(found[0][1] if found else "")')
test -n "$UDID" || { xcrun simctl list devices available; exit 1; }
{ sw_vers; xcodebuild -version; sysctl -n machdep.cpu.brand_string hw.ncpu hw.memsize; echo "iPhone 17, iOS 27.2, $BUNDLE"; } | tee "$OUT/machine.txt"
# The keys on screen, as a phone with no keyboard of its own.
defaults write com.apple.iphonesimulator ConnectHardwareKeyboard -bool false
xcrun simctl boot "$UDID" || true
xcrun simctl bootstatus "$UDID" -b > /dev/null
xcrun simctl ui "$UDID" appearance light

docs() { echo "$(xcrun simctl get_app_container "$UDID" "$BUNDLE" data)/Documents"; }
link() { xcrun simctl terminate "$UDID" "$BUNDLE" 2> /dev/null; xcrun simctl launch "$UDID" "$BUNDLE" -perfOpen "agenteschat://preview/app-page?$1" > /dev/null; }
# Waits until the app's log has `$1` more than `$2` times.
seen() { local n; n=$(grep -c "$1" "$LOG" 2> /dev/null); echo "${n:-0}"; }
until_more() { local end=$((SECONDS + 40)); while [ "$SECONDS" -lt "$end" ]; do [ "$(seen "$1")" -gt "$2" ] && return 0; sleep 0.3; done; echo "::warning::nothing new: $1"; return 1; }

xcrun simctl install "$UDID" "$PLAIN"
xcrun simctl launch "$UDID" "$BUNDLE" > /dev/null; sleep 12
xcrun simctl io "$UDID" screenshot "$OUT/00-app.png" > /dev/null 2>&1
LOG="$(docs)/apppage.txt"

echo "== times"
if [ -z "${SKIP_TIMES:-}" ]; then
  for kit in small real; do
    for i in 1 2 3 4 5; do
      before=$(seen '\] rows')
      link "kit=$kit&kb=avoid&inset=tell&back=none&n=cold$i"
      until_more '\] rows' "$before"; sleep 0.5
    done
    before=$(seen runs-done)
    link "kit=$kit&kb=avoid&inset=tell&back=none&runs=7"
    until_more runs-done "$before"
  done
fi
cp "$LOG" "$OUT/times.txt" 2> /dev/null; echo "::group::times"; cut -c1-400 "$OUT/times.txt"; echo "::endgroup::"; rm -f "$LOG"

echo "== files for the pickers"
xcrun simctl launch "$UDID" com.apple.DocumentsApp > /dev/null; sleep 6
xcrun simctl terminate "$UDID" com.apple.DocumentsApp
for p in "$HOME/Library/Developer/CoreSimulator/Devices/$UDID/data/Containers/Shared/AppGroup"/*/.com.apple.mobile_container_manager.metadata.plist; do
  if [ "$(/usr/libexec/PlistBuddy -c "Print :MCMMetadataIdentifier" "$p")" = group.com.apple.FileProvider.LocalStorage ]; then
    dir="$(dirname "$p")/File Provider Storage"; mkdir -p "$dir"
    echo "Bread 5.00" > "$dir/Price list.txt"; ls -la "$dir"
  fi
done
# Minutes on a simulator that just started, and only the last test needs it.
[ -n "$TESTS" ] || xcrun simctl addmedia "$UDID" "$HERE/../samples/picture.jpg" > /dev/null 2>&1 &

cd "$HERE" && xcodegen generate --quiet
drive() { # <name> <only-testing...>
  local name=$1; shift
  xcrun simctl io "$UDID" recordVideo --codec h264 --force "$WORK/$name.mp4" > "$OUT/$name-video.txt" 2>&1 &
  local video=$!; sleep 2
  echo "$(python3 -c 'import time;print(int(time.time()*1000))') [video] $name started" >> "$OUT/marks.txt"
  TEST_RUNNER_OUT="$OUT" TEST_RUNNER_DOCS="$(docs)" TEST_RUNNER_BUNDLE="$BUNDLE" \
    perl -e 'alarm shift; exec @ARGV' "$LIMIT" xcodebuild test -project Drive.xcodeproj -scheme Drive -destination "id=$UDID" -parallel-testing-enabled NO \
    -derivedDataPath "$RUNNER_TEMP/drive" "$@" > "$OUT/$name-xcodebuild.txt" 2>&1
  echo "xcodebuild $name: $?"
  grep -E "error:|Test Case.*(passed|failed)|Executed" "$OUT/$name-xcodebuild.txt" | head -60
  kill -INT "$video"
  for _ in $(seq 60); do kill -0 "$video" 2> /dev/null || break; sleep 0.5; done
  kill -TERM "$video" 2> /dev/null
  mv "$WORK/$name.mp4" "$OUT/" 2> /dev/null
  cp "$(docs)/apppage.txt" "$OUT/$name-log.txt"; echo "::group::$name log"; cut -c1-500 "$OUT/$name-log.txt"; echo "::endgroup::"; rm -f "$(docs)/apppage.txt"
}
echo "== plain build"
# Dark and light, when a test asks: XCUITest's own switch did not reach the app.
( while :; do if [ -f "$OUT/look" ]; then xcrun simctl ui "$UDID" appearance "$(cat "$OUT/look")"; rm -f "$OUT/look"; fi; sleep 0.5; done ) &
LOOK=$!
trap 'kill "$LOOK" 2> /dev/null' EXIT
only=(); for t in ${TESTS:-}; do only+=("-only-testing:DriveTests/AppPageTests/$t"); done
if [ "${#only[@]}" = 0 ]; then only=("-skip-testing:DriveTests/AppPageTests/test30Viewer"); fi
LIMIT=1500 drive page "${only[@]}"
xcrun simctl pbpaste "$UDID" > "$OUT/pasteboard.txt" 2>&1
rec="$(docs)/recording.m4a"
if [ -f "$rec" ]; then cp "$rec" "$OUT/"; afinfo "$rec" > "$OUT/recording-afinfo.txt" 2>&1; fi
afinfo "$HERE/../samples/note.ogg" > "$OUT/note-ogg-afinfo-mac.txt" 2>&1

if [ -z "${SKIP_VIEWER:-}" ]; then
  echo "== the made-up workspace's build"
  xcrun simctl terminate "$UDID" "$BUNDLE" 2> /dev/null
  xcrun simctl install "$UDID" "$PICTURES"
  xcrun simctl launch "$UDID" "$BUNDLE" > /dev/null; sleep 10
  xcrun simctl io "$UDID" screenshot "$OUT/30-workspace.png" > /dev/null 2>&1
  LIMIT=420 drive viewer -only-testing:DriveTests/AppPageTests/test30Viewer
fi
# Half size is enough to read, and light enough to keep.
for f in "$OUT"/*.png; do sips -Z 1311 "$f" > /dev/null 2>&1; done
ls -la "$OUT"
