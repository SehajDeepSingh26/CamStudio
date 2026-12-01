# CamStudio

Chrome extension that sits between your camera and any website. Features: mirror, background
blur, custom background image, bottom-left / bottom-right tile layout, freeze camera, panic privacy,
snapshot of your processed feed, screen-share handling (freeze the shared screen, plus your camera as a
bottom-corner tile on top of it), "screen in camera" (your camera feed shows a screen, with you as a corner
tile) and an on-page preview of exactly what your camera is sending. Everything runs locally; nothing is uploaded.

## Setup
1. `npm install` (also copies MediaPipe's wasm files and downloads the ~250 KB segmentation model)
2. `npm run build`
3. Open `chrome://extensions`, turn on Developer mode, click **Load unpacked**, pick the `dist/` folder.
4. Reload any open call tab once, then start your call. Click the CamStudio icon for controls.

`npm run dev` rebuilds on every save (click the reload icon on the extension card after each rebuild).

## Preview what others see
Click the CamStudio icon > **Preview what others see**. A small draggable tile appears on your call
tab showing the exact stream the site receives: mirror, background, layout, screen in camera, freeze and
privacy all included. Drag it by its title bar. **Float** pops it out as an always-on-top
Picture-in-Picture window (handy while presenting); **x** closes it.
- It needs your camera running on that page (the status pill tells you if it is waiting).
- The tile is page UI, not part of the video, but if you share your whole screen others can see it.
  Don't pick the call tab itself as the screen for "screen in camera" (mirror tunnel).

## Finger snap to vanish (gestures)
Turn on **Finger snap to vanish** in the popup. With your hand in view of the camera, pinch your thumb and
middle finger together, then snap. Your picture freezes and crumbles into dust that drifts away until only a
background or shared screen remains. Snap again and the dust flies back together. **Vanish now / Return**
does the same from the popup (use it to test the animation without a perfect snap).
- Needs the hand model: run `npm run setup` once (downloads `public/models/hand_landmarker.task`), then `npm run build`.
- Detection is a heuristic (a pinch followed by a quick release), not a trained snap model. If it fires too
  easily or not enough, adjust the constants at the top of `src/inject/gesture.ts`. Open the call tab's
  DevTools Console (F12) and filter on `CamStudio` while trying a snap. Logs report whether tracking is enabled,
  whether a hand is visible, thumb-to-fingertip distance ratios and pinch/release outcomes, and whether the
  resulting vanish/return toggle was saved. No-hand and hand-distance diagnostics are printed every couple
  seconds while snap tracking is active.
- With no background replacement selected, the hidden camera output uses a dark backdrop. A 3 second
  person-only animation; the return takes under 2 seconds.
- Hand tracking adds some CPU load while the switch is on. It runs about 25 times a second on a small copy
  of the frame.

## Screen in camera
1. Join your call with the camera on.
2. Click the CamStudio icon and turn on **Show screen in my camera**.
3. A blue **Choose screen** button appears at the top right of the call tab. Click it and pick a
   screen, window or tab in Chrome's normal picker.

Your camera feed becomes that screen with you as a tile in the corner set under "Screen". Turn the
switch off to go back. Freeze screen freezes the screen part only; Freeze camera freezes you only;
Privacy shows your blurred/black camera and hides the screen.
(The click must happen on the page itself because Chrome only allows screen capture right after a
click on that page.)

## If something doesn't work: where to find logs
- **A call tab / snap detection:** press F12 on the call tab, open the **Console** tab, type `CamStudio` into
  the filter box, and make sure Info messages are enabled. Enable both the CamStudio master switch and
  **Finger snap to vanish**. Look for `Snap tracking enabled`, followed by `hand detected` (or `no hand
  detected`), then `pinch started`, `Snap detected`, `Snap recognized`, and `Snap done`. If tracking says it
  is disabled or blocked, check those two switches. If the hand model fails to load, run `npm run setup`,
  rebuild with `npm run build`, reload the extension at `chrome://extensions`, and reload the call tab.
- **Extension errors:** `chrome://extensions` > CamStudio > **Errors** button (only shown if there are any).
- **Popup:** right-click the popup > Inspect > Console.

## Hotkeys (change at chrome://extensions/shortcuts)
- Alt+Shift+P: panic privacy, press again to restore
- Alt+Shift+F: freeze / unfreeze camera
- Alt+Shift+D: freeze / unfreeze the shared screen (your camera tile stays live)
- Alt+Shift+S: save snapshot (PNG)

## Where to change things
| I want to change...                         | File                              |
|---------------------------------------------|-----------------------------------|
| Add or rename a setting                     | `src/shared/settings.ts`          |
| How a frame looks (blur, tile, privacy)     | `src/inject/compositor.ts`        |
| Which frame is shown (live/frozen/privacy)  | `src/inject/pipeline.ts`          |
| Person cutout quality / model               | `src/inject/segmenter.ts`         |
| Camera + screen-share interception          | `src/inject/index.ts`             |
| Screen-in-camera source and its freeze      | `src/inject/screen-source.ts`     |
| Snap detection thresholds                   | `src/inject/gesture.ts`           |
| Vanish / return animation                   | `src/inject/snap-effect.ts`       |
| On-page preview tile (and Float)            | `src/inject/preview.ts`           |
| On-page "Choose screen" button / status pill | `src/content/badge.ts`, `bridge.ts` |
| Screen share: freeze, camera tile, privacy  | `src/inject/screen-pipeline.ts`   |
| Frame timer / track lifecycle helpers       | `src/inject/stream-utils.ts`      |
| Which pipelines are alive                   | `src/inject/registry.ts`          |
| Popup controls and look                     | `src/popup/*`                     |
| Hotkeys                                     | `manifest.json` + `src/background/service-worker.ts` |
| The red status pill                         | `src/content/badge.ts`            |

## Known limitations / things to verify first
- **Background shows instead of you?** Set `INVERT_MASK = true` in `src/inject/segmenter.ts`.
- **No background effects on some sites:** strict page security policies (CSP) can block loading
  the segmentation engine. Mirror, freeze and privacy still work. The fix is to move segmentation
  out of the page (planned).
- **Hidden tabs:** both pipelines are driven by a Web Worker timer so they keep running while the call
  tab is in the background (needed when presenting). If a site's security policy blocks workers it
  falls back to a normal timer, which Chrome may throttle in hidden tabs.
- **Screen share + camera tile:** the tile is a second copy of you inside the presentation stream, so
  on Meet/Zoom others see you in your camera tile and in the shared screen. Set it to "No camera"
  if you don't want that. The tile needs your camera to be on in the same tab.
- **Screen in camera** needs your camera already running in the call tab, and the Choose screen button
  appears in the top frame of the page only.
- **Trusted Types sites (Meet, etc.):** strict page policies can block MediaPipe hand tracking and background
  segmentation. A `TrustedScriptURL` warning from the frame timer is separate: it falls back to a normal
  timer, which may be throttled in hidden tabs.
- **Only one copy:** if two CamStudio copies are installed, the second stays idle (console warning) so the
  camera is never processed twice. Remove duplicates in `chrome://extensions`.
- **After reloading the extension, reload your call tab** (an old tab keeps the old scripts).
- Chrome's own "Stop sharing" bar still works; it ends the share and the site is told.
- Mirror applies to the stream itself, so the site's self-view and what others see are both mirrored.
- Not yet implemented: overlays (v2), gesture controls (v3).
