# PROTOTYPE, throwaway: an app's page in the phone app's WebView

Never merged. One screen of the phone app (`app/preview/app-page.tsx`, measuring builds only) shows the bridge
prototype's WhatsApp inbox in a WebView under the sealed frame's policy (`isolatedPage`, `ISOLATED_WEB_VIEW`), with the
host's side of the bridge in React Native (`AppPageScreen.tsx`).

## Run it

1. `bun apps/mobile/src/features/prototype-app-page/gen.ts` writes `build.gen.ts` (the page's scripts and styles as
   text). It reads the bridge prototype's four files in `apps/web/prototypes/app-page-bridge`.
2. `scripts/rebuild.sh <repo root> <work folder> <apk>` bundles the app's JavaScript with `EXPO_PUBLIC_PERF_LOG=1`,
   compiles it for Hermes, swaps it into an emulator build of the preview app (CI's `android-emulator-<run>` artifact of
   `android.yml`), signs it with a debug key and installs it. The work folder holds `entry.txt`, `swap.py` and
   `debug.keystore`.
3. Open `agenteschat://preview/app-page?kit=real&kb=avoid&inset=tell&back=host&start=/c/c1&n=1`. Every fact is one
   `[apppage]` line in the device log.

- `kit=small|real`: the bridge prototype's kit (React and five components, 224,792 bytes) or a kit of the real size
  (the same plus 26 parts of the product's kit, 469,536 bytes, and 119,915 bytes of the product's styles, parsed and
  never applied).
- `kb=none|avoid`: whether the host gives up the keyboard's room under the page.
- `inset=none|tell`: whether the host tells the page the bottom inset.
- `back=host|none`: whether the host answers the back press with a route of the app first.
- `back=prevent|edge|web`, `swipe=edge`, `own=1`: the iPhone's ways back, below.
- `obs=off`: the web view stops minding the keyboard by itself (iOS). `fit=16|max`: a reply field of 16px, or a scale
  limit in the page's viewport. `vv=1`: the page tries to keep to the part of itself in sight.
- `dim=bar|over`, `bar=system`: what dims the bar, and the system's own bar with no color of ours.
- `lab=1`: buttons for pictures, files, sounds, recording and copying. `runs=7`: shows the page seven times, to time it.
- `n`: any other value starts the page afresh while the app runs.

## What it showed on Android

Android 16 emulator (`pixel_api36`, x86_64, 8 cores of a desktop under KVM), WebView 133.0.6943.137, a release build.
Pictures and the raw lines are in `out/`. The iPhone's run is below.

| | Small kit | Real-size kit |
| --- | --- | --- |
| The document handed to the WebView | 257,996 bytes | 622,592 bytes |
| Running the kit's script | 8 ms | 54 ms |
| Screen mounted to the page's first script | 55 ms | 98 ms |
| Screen mounted to first paint | 165 ms | 204 ms |
| Screen mounted to the list's rows on screen | 276 ms | 247 ms |
| The same, the app started straight into the page: first paint | 583 ms | 669 ms |
| The same: rows on screen | 1,356 ms | 1,375 ms |

Medians of six runs with the app running and five from a cold start. The emulator runs on a desktop's processor, so a
phone takes several times longer for the script.

- **Messages** go both ways under the sealed policy: the page through `ReactNativeWebView.postMessage`, the host by
  calling `__agentesHost` with `injectJavaScript`.
- **Keyboard.** Left alone it covers the page and the page hears nothing: no resize, the same height, the reply field
  under the keys. The keyboard library's avoiding view came out short by the height of the bar above. Giving up the
  keyboard's height under the page, as the chat does, makes the page 464 high instead of 800, fires `resize` in it and
  leaves the reply field just above the keys.
- **Safe areas.** `env(safe-area-inset-*)` is `0px` on every side, even with `viewport-fit=cover`, and the page's bottom
  runs under the gesture bar. Told the inset by the host (24 at rest, none with the keyboard up) the page pads for it.
- **Back.** With nothing done the back press leaves the screen whatever the route. With the host keeping the app's
  routes it goes back one route first and leaves after that, for the button and for the swipe from the edge. The
  page's own back row asks to `go` to the list: the host has to read a `go` to the route under the top as a step back,
  or the list lands above the conversation and back returns to it.
- **Dim.** A dialog of the page asks, and the bar takes the scrim's tone with the status icons in it.
- **Theme.** The system going dark reaches the page through the host's `theme`.

Not tried on Android: a real phone's processor, a page that draws with the product's parts, Android's predictive back
(off in the app's config), a bar with buttons while dimmed.

## What it showed on an iPhone simulator

`.github/workflows/prototype-app-page-ios.yml` builds the simulator app once, keeps it, puts each commit's JavaScript in
it and runs `ios/drive.sh`: XCUITest touches the page and nothing is asserted, so a green run means only that it ran.
iPhone 17 on iOS 27.2, Xcode 27.2, a release build, GitHub's `xcode-27` runner (Apple M1, 3 virtual cores, 7 GB).

- [Full run](https://github.com/arthur-forks/agentes-chat/actions/runs/50964665089), commit `c2d1a9e25d`: every test.
- [Follow-up run](https://github.com/arthur-forks/agentes-chat/actions/runs/50977026369), commit `a5b8f4bce8`: the
  keyboard switch, six more refused swipes, the system's bar, the file picker.
- [A first run](https://github.com/arthur-forks/agentes-chat/actions/runs/50951642817) drove the page and lost its
  pictures and logs to a time limit. Nothing here rests on it.

The recordings stay in the runs' artifacts for 14 days. The lines and a few pictures are in `out/ios/`.

| | Android emulator | iPhone simulator |
| --- | --- | --- |
| Messages under the sealed policy | both ways | both ways |
| Keyboard left alone | covers the field, no `resize` | the web view scrolls the field into sight and the page's header out of it, no `resize` |
| Host gives up the keyboard's height | works | **the page goes blank**, unless the web view's own keyboard handling is off |
| Focus on a 14px field | no zoom seen | zooms to 1.14, and "Send" leaves the screen |
| `env(safe-area-inset-bottom)` | 0 | 34, but often 0 at first |
| Back gesture with the host's `BackHandler` | one route back | **closes the app's page**, whatever the route |
| Page's dialog dims the bar | yes | yes, by color or by a scrim over it |

### Keyboard (`out/ios/keyboard.png`)

Left to right in the picture:

1. **Left alone.** The field is in sight, the page's header is not, and the page is zoomed.
2. **Host gives the room, as on Android.** Blank page. The web view had already taken the keyboard's height off what it
   shows, the host took it again, and the page read a visible area of 0 by 0. Same result with a 14px field, a 16px
   field and a scale limit.
3. **The same with `removeIosKeyboardObserver`** (a prop of react-native-webview 14, read once at mount). The page is
   laid out right, 362 high instead of 758, and hears `resize`. The 14px field still zooms it.
4. **The same with a 16px field.** Right: header, messages, field and "Send" in sight, and the reply was sent. This is
   the one that works.
5. **The page keeping to its visible area by itself, the host doing nothing.** Did not work as built: the field stayed
   under the keys. Our style was probably overridden by the kit's, so this says little about the idea.

A scale limit in the viewport (`maximum-scale=1`) also stopped the zoom. The system's bar with the arrows and the check
mark sits over the keys and is part of the height the keyboard library reports (396).

### Safe areas (`out/ios/inset.png`)

With nothing told, the page's bottom bar runs into the home indicator's area. Told 34 by the host, it clears it. The web
view does fill `env(safe-area-inset-bottom)` with 34 here, but the page read 0 at its first paint in 31 of 58
loads and 34 in the rest, 34 later in all that asked again, and 0 while the host gave room to the keyboard. A page that pads for both would pad twice. The top is 0 below
our bar, and once read 116 with the page running under the system's.

### Back

| How | Swipe from the edge, two routes deep |
| --- | --- |
| Nothing, or `BackHandler` as on Android | Closes the app's page. `BackHandler` hears nothing on iOS |
| The stack refuses the removal (`usePreventRemove`) | One route back, **after the whole screen slid away**, the screen under it showed with its keyboard up, and the page slid back in |
| The web view's own history | Nothing happens. `history.length` stays 1 in the sealed page, and the page's own Back did nothing in this mode |
| **A 24-point strip of ours over the left edge, the system's swipe off while a route is under** | **One route back, at once.** At the first route the system's swipe leaves, as anywhere |

- **The refused removal also lost the bar once** in eight refused swipes: no title and no back button until the app was
  started again (the last picture in `out/ios/back-refused.png`). That one was the second refusal on the same screen.
  Six tries on a fresh screen did not repeat it, and the cause was not looked for.
- **The bar's back button** is fine with the refused removal: one route back, nothing slides. The strip needs it too.
- **The strip** (`out/ios/back-strip.png`) does not follow the finger, and a swipe from the middle of the page does
  nothing while a route is under. Elsewhere on this iOS a swipe from anywhere goes back. It covers 24 points of the
  page, and what that does to a press there was not tried.
- **`back` as a message** pops the same stack, and goes to its fallback when the page was opened straight on a route.
- **A table that scrolls sideways** keeps the swipe, also when it is already at its start.
- `fullScreenGestureEnabled: false` leaves only the edge for the system's swipe.

### Dim and theme (`out/ios/dim.png`)

Three ways, all worked, with the page's scrim at 151 of 255:

- **The bar's own color:** 153. The glass around the back button stays lighter than the rest.
- **A scrim over the bar (`FullWindowOverlay`):** 153, and the button and the status icons dim with it. A press on it
  reached the host, which had the page close its dialog.
- **The same over the system's glass bar, the page running under it:** it dims, but to 127, darker than the page, since
  the page's scrim shows through the glass as well. With the page starting below the bar the tones match.

The system going dark reached the page through `theme`, with the file picker open over it and what was typed kept. The
dim in dark was not seen: the simulator took about two minutes to turn dark.

### Pictures, files, sounds, copying (`out/ios/files.png`)

None of these was measured on Android.

- **`blob:` pictures.** WebP and JPEG handed in as base64 (20,774 and 28,504 bytes) drew at full size, in 36 to 129 ms
  and 213 to 271 ms in the slower viewer build.
- **Pickers opened by the host.** A file and a photo were picked, and name, size and type reached the page. Canceling
  gives an empty list. The page kept its state through all of them.
- **The product's viewer** opened over the page and closed back to it, state kept. In the made-up workspace's build.
- **Sounds played by the host** with the product's player: Opus in Ogg and AAC, 3 s each, both played to their end by
  the player's own report. Nobody heard them. Only iOS 27.2 was tried, and the app goes back to 16.4.
- **Recording.** The product's options make AAC in `.m4a`, mono, 22,050 Hz, 48,000 bit/s asked. `afinfo` confirms it
  on a 2 s recording, silent here. expo-audio's list of iOS formats has no Opus, so a voice message that must be Opus
  in Ogg has to be converted after.
- **Copying.** The host's copy works. `navigator.clipboard` does not exist in the page, but `execCommand("copy")` on a
  press **does copy without the host**.
- **The page's own `<input type="file">`** opened the system's menu, Photo Library and Choose File, under the sealed
  policy. Choosing through it was not tried.
- **A newer kit.** A message of an unknown type with `wire: 2` was ignored and the page went on.
- **The network** stayed shut: the page's `fetch` failed.

### Time to show

| | Small kit | Real-size kit |
| --- | --- | --- |
| The document handed to the web view | 266,320 bytes | 630,916 bytes |
| Running the kit's script | 16 ms | 38 ms |
| Screen mounted to the web view starting to load | 1,075 ms | 885 ms |
| Screen mounted to first paint | 1,214 ms | 1,026 ms |
| The page's first script to first paint | 116 ms | 127 ms |
| The app started straight into the page: first paint | 1,418 ms | 1,583 ms |

Medians of six with the app running and five from a cold start. The rows came within 70 ms of the first paint. Read
only the shape: most of the wait is the web view starting, not the kit. The document is about 8 KB larger than in
Android's run. A booted simulator overloads this runner image
([known](https://github.com/actions/runner-images/issues/15553)), and later launches in the same run took 4 to 9 s.

### Not tried on an iPhone

- **A real iPhone:** its times, how the strip feels under a thumb, sound through a speaker, a recording with a voice in
  it, and a hardware or third-party keyboard.
- Any iOS but 27.2, Opus in Ogg above all. Any size but the iPhone 17's, landscape, larger text, VoiceOver.
- A strip that moves the page with the finger, and a press on the page under the strip.
- The working keyboard setup together with the strip, or with the real-size kit.
- Bytes of a picked file handed into the page, and a large file.
