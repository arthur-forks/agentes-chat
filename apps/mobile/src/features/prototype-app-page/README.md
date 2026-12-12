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
- `n`: any other value starts the page afresh while the app runs.

## What it showed

Android 16 emulator (`pixel_api36`, x86_64, 8 cores of a desktop under KVM), WebView 133.0.6943.137, a release build.
No iPhone: that needs a Mac. Pictures and the raw lines are in `out/`.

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

Not tried: an iPhone, a real phone's processor, a page that draws with the product's parts, Android's predictive back
(off in the app's config), a bar with buttons while dimmed.
