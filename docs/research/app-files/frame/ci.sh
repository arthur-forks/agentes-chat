#!/bin/bash
# ci.sh <group>   frame-<browser>, on GitHub's Linux or Mac. Bun, Playwright and its one browser come as plain packages,
# their install scripts off; the sounds and pictures are made here by ffmpeg. Output in out/<group>.txt, as group.sh does.
cd "$(dirname "$0")"; name=$1; which=${name##*-}; mkdir -p ../out deps; o=$PWD/../out/$name.txt; w=$HOME/appfiles-frame; mkdir -p "$w/media" "$w/files"
echo "# $(date -u +%FT%TZ) $(uname -srm) $(sw_vers -productVersion 2>/dev/null)" > "$o"
case "$(uname -s)-$(uname -m)" in Linux-*) b=bun-linux-x64;; Darwin-arm64) b=bun-darwin-aarch64;; *) b=bun-darwin-x64;; esac
{ (cd deps && echo '{"private":true}' > package.json && npm install --ignore-scripts --no-audit --no-fund @oven/$b@1.4.4 playwright@1.66.1); export BUN=$PWD/deps/node_modules/@oven/$b/bin/bun
  if [ "$(uname)" = Linux ]; then sudo apt-get update -qq; sudo apt-get install -y -qq ffmpeg xclip xvfb pulseaudio; pulseaudio --start --exit-idle-time=-1; pactl load-module module-null-sink; else brew install -q ffmpeg; fi
  case $which in chromium|firefox|webkit) (cd deps && npx playwright install $([ "$(uname)" = Linux ] && echo --with-deps) $which);; safari) sudo safaridriver --enable;; esac
  cd "$w/media"; f="ffmpeg -v error -y"; s="-f lavfi -i sine=frequency=440:duration=3"
  $f -f lavfi -i "mandelbrot=size=4000x3000:rate=1,noise=alls=12" -frames:v 1 -q:v 3 photo.jpg; $f -f lavfi -i "mandelbrot=size=1920x1080:rate=1" -frames:v 1 shot.png; $f -f lavfi -i "color=c=orange:size=320x200" -frames:v 1 small.png
  $f $s -ac 1 -ar 48000 -c:a libopus -b:a 24k -application voip opus-in-ogg.ogg; $f $s -c:a libopus opus-in-webm.webm; $f $s -c:a aac aac-in-mp4.m4a; $f $s -c:a libmp3lame mp3.mp3; $f $s -c:a libopus -f mp4 opus-in-mp4.mp4; $f $s -ar 8000 -ac 1 -c:a libopencore_amrnb amr.amr || rm -f amr.amr
  ls -l; for n in 50 256; do head -c ${n}m /dev/urandom > "$w/pick-$n.bin" || dd if=/dev/urandom of="$w/pick-$n.bin" bs=1048576 count=$n; done; } > setup.log 2>&1
cd "$(dirname "$o")/../frame"; [ -s "$w/media/opus-in-ogg.ogg" ] || tail -30 setup.log | tee -a "$o"
if [ "$which" = safari ]; then node safari.mjs "$w"; elif [ "$(uname)" = Linux ]; then xvfb-run -a -s "-screen 0 1400x1000x24" node run.mjs "$which" "$w"; else node run.mjs "$which" "$w"; fi 2>&1 | tee -a "$o"; code=${PIPESTATUS[0]}
echo "[exit $code]" >> "$o"; exit $code
