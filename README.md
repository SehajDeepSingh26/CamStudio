# CamStudio

A Chrome extension that sits between your camera and any website. Google Meet, Microsoft Teams,
StudyStream, webcam test pages and streaming sites all receive your camera **after** CamStudio has
processed it, so every effect is seen by everyone on the call. No extra app or virtual camera driver
is needed.

**Everything runs on your computer.** No video, picture or setting is ever uploaded.

---

## Contents

- [What it can do](#what-it-can-do)
- [Install](#install)
- [Quick start: your first test](#quick-start-your-first-test)
- [Features in detail](#features-in-detail)
  - [On/off switch](#onoff-switch)
  - [Privacy (panic button)](#privacy-panic-button)
  - [Freeze camera](#freeze-camera)
  - [Snapshot](#snapshot)
  - [Preview what others see](#preview-what-others-see)
  - [Mirror](#mirror)
  - [Background: blur or image](#background-blur-or-image)
  - [Layout: corner tile](#layout-corner-tile)
  - [Screen sharing extras](#screen-sharing-extras)
  - [Screen in camera](#screen-in-camera)
  - [Snap to vanish, peace sign to return](#snap-to-vanish-peace-sign-to-return)
  - [Capture background](#capture-background)
  - [Reactions: your own gesture + animation](#reactions-your-own-gesture--animation)
  - [Privacy screen style](#privacy-screen-style)
- [Keyboard shortcuts](#keyboard-shortcuts)
- [The pill on the page](#the-pill-on-the-page)
- [Which sites it works on](#which-sites-it-works-on)
- [Privacy and data](#privacy-and-data)
- [Troubleshooting](#troubleshooting)
- [For developers](#for-developers)

---

## What it can do

| Feature | In one line |
|---|---|
| Privacy | Instantly hide your camera behind a heavy blur or black screen |
| Freeze camera | Keep sending the current picture while you move freely |
| Snapshot | Save what your camera is sending as a PNG |
| Preview | A small on-page window showing exactly what others see |
| Mirror | Flip your picture left to right |
| Background | Blur your room or replace it with an image |
| Layout | Show yourself as a tile in the bottom-left or bottom-right corner |
| Screen share extras | Freeze your shared screen, or put your camera on top of it |
| Screen in camera | Your camera feed becomes a screen, with you in the corner |
| Snap to vanish | Snap your fingers to crumble away; show a peace sign to come back |
| Capture background | Save a picture of your empty room so vanishing looks real |
| Reactions | Make a gesture and your own GIF/animation plays on your video |

---

## Install

CamStudio is not on the Chrome Web Store yet, so you build it once and load it yourself.
You need [Node.js](https://nodejs.org) 18 or newer, and Chrome, Edge or Brave.

```bash
npm install      # downloads the libraries and the two AI models (about 8 MB)
npm run build    # creates the dist/ folder
```

Then in the browser:

1. Open `chrome://extensions` (Edge: `edge://extensions`).
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and select the `dist/` folder.
4. Pin CamStudio from the puzzle-piece menu so its icon is always visible.
5. **Reload any tab that already had your camera open.** Tabs opened before the install keep
   running without CamStudio.

---

## Quick start: your first test

1. Open <https://webcamtests.com> and click **Test my cam**. Allow camera access.
2. Click the CamStudio icon. Turn on **Mirror my video** and watch your picture flip.
3. Under **Background**, click **Blur**. Your room blurs after a second or two (the model loads
   the first time).
4. Press **Alt+Shift+H**. Your picture is hidden. Press it again to come back.
5. Click **Preview what others see** to get a small window showing the exact outgoing stream.

If all of that works, try a real call: open <https://meet.jit.si> or <https://meet.google.com> and
join the same meeting from your phone to see yourself from the other side.

---

## Features in detail

All controls live in the popup that opens when you click the CamStudio icon. Changes apply
instantly to every tab, and the extension remembers them.

### On/off switch

The switch next to the **CamStudio** title turns every effect off at once. Your camera then
goes through untouched. Use it to quickly check whether a problem is caused by CamStudio.

### Privacy (panic button)

**Button:** Privacy · **Shortcut:** Alt+Shift+H

Replaces your picture with a heavy blur or plain black (see [Privacy screen style](#privacy-screen-style)).
Press again to come back. Use it when someone walks in, or you need a moment off camera without
turning the camera off (turning it off and on can take several seconds on some sites).

While a screen is showing, the **Privacy also hides screen** switch decides what happens to it. See
[Screen sharing extras](#screen-sharing-extras).

### Freeze camera

**Button:** Freeze camera · **Shortcut:** Alt+Shift+F

Holds the current picture and keeps sending it, so you appear still while you move, eat or step
away for a moment. Press again to go live.

### Snapshot

**Button:** Snapshot · **Shortcut:** Alt+Shift+U

Downloads a PNG of exactly what your camera is sending, effects included.

### Preview what others see

**Button:** Preview what others see

Shows a small draggable window on the call tab with the exact stream the site receives:
mirror, background, layout, freeze and privacy all included.

- Drag it by its title bar.
- **Float** pops it out as an always-on-top Picture-in-Picture window, handy while presenting.
- **x** closes it.

It needs your camera to be running on that tab. The window is part of the page, not the video,
but if you share your **whole screen**, others can see it.

### Mirror

**Switch:** Mirror my video

Flips your picture left to right. This changes the stream itself, so both your own view and what
others see are flipped. Note that many call sites already mirror your self-view, so you may see
the opposite of what you expect in your own tile while others see it correctly.

### Background: blur or image

**Choice:** None · Blur · Image

- **Blur** blurs everything behind you. The **Blur strength** slider sets how strong.
- **Image** replaces your room with a picture. Click **Choose image** to pick one from your
  computer; it is resized and stored in the extension.

A small AI model finds where you are in the picture. It loads the first time you pick an effect,
which can take a second or two. Good, even lighting gives the cleanest edges.

### Layout: corner tile

**Choice:** Full frame · Bottom left · Bottom right

Shrinks you into a corner tile over your background. **Tile size** sets how big the tile is.
Works best combined with a background image.

### Screen sharing extras

These apply when **the call site** shares your screen (you clicked "Present" or "Share screen" in
Meet, Teams and so on). Start the share **after** loading CamStudio and reloading the tab.

| Control | What it does |
|---|---|
| **Freeze screen** (Alt+Shift+K) | Holds the current picture of your shared screen while you keep working. Your camera tile stays live. |
| **Screen: No camera / Bottom left / Bottom right** | Puts your camera cutout in that corner of the shared screen, presenter style. |
| **Camera size** | How big your cutout is on the shared screen. |
| **Privacy also hides screen** | On: Privacy blacks out the shared screen too. Off: the screen stays visible and only you are hidden. It does nothing unless a screen is showing. |

> On Meet and Teams, putting your camera on the shared screen means people see you twice: in your
> normal camera tile and inside the presentation. Pick **No camera** if you don't want that.

Chrome's own **Stop sharing** bar still works and tells the site the share has ended.

### Screen in camera

**Switch:** Show screen in my camera

The opposite of the above: your **camera** feed shows a screen, window or tab, with you as a corner
tile (position and size from the **Screen** settings). Useful on sites that don't support screen
sharing, or when you want your screen in your camera tile.

1. Start your camera on the call tab.
2. Turn on **Show screen in my camera**.
3. A blue **Choose screen** button appears at the top right of the call tab. Click it and pick
   what to show in Chrome's usual picker.

Chrome only opens the picker right after a click **on the page itself**, which is why the button
is on the page and not in the popup. Turn the switch off to go back to your normal camera.

- **Freeze screen** freezes only the screen part; **Freeze camera** freezes only you.
- Don't pick the call tab itself, or you'll get an endless mirror tunnel.

### Snap to vanish, peace sign to return

**Switch:** Finger snap to vanish · **Style:** Dust · Fade · **Button:** Vanish now / Return

Snap your fingers on camera and you disappear; your room (or screen) stays.

- **To vanish:** hold your hand up so the camera sees it, press your **thumb and middle finger**
  together for a moment, then snap.
- **To come back:** make a **peace sign** (index and middle finger up and spread apart, the other
  fingers folded) and hold it for about half a second.
- **Dust** crumbles you into pieces that drift away and fly back; **Fade** simply fades you out and in.
- **Vanish now / Return** does the same thing from the popup, which is handy to try the effect
  without a perfect snap.
- **Mute mic while vanished** (on by default) silences your microphone while you are gone and
  brings it back when you return. If you had muted yourself in the call app, you stay muted.
  The call app still shows you as unmuted; it simply receives silence.

For the best results, [capture your background](#capture-background) first. Without it, the space
you leave is filled with a dark backdrop (or your chosen background image or blur).

Tips for reliable detection:

- Good light on your hand, and your hand clearly in frame (not at the very edge).
- Hold the pinch still for a moment before snapping. A slow release is ignored on purpose, so
  relaxing your hand doesn't trigger it.
- An "OK" sign (thumb on index finger) does not count.
- Hand tracking adds some CPU load. Turn the switch off when you don't need it.

### Capture background

**Button:** Capture background

Takes one picture of your empty room so that when you vanish, the room shows where you were and
it looks like you simply left.

1. Click **Capture background**.
2. You have **3 seconds** to step out of frame. A small pill at the top right of the call tab counts down.
3. Stay out of frame until it says **Background captured**.

The picture stays **in memory only** for **10 minutes** and is deleted when your camera stops.
It is never saved to disk or uploaded. The popup shows how many minutes are left.

### Reactions: your own gesture + animation

**Popup:** Reactions (one switch per reaction)

Hold a gesture on camera and a short animation plays on your video for everyone to see: confetti
for a thumbs up, hearts from an "I love you" sign, a fireball on your open palm that explodes when you
close your fist, anything you like.

- You choose the gesture (a ready-made one such as thumbs up, "I love you", OK or a wave, or your own finger
  rule) and the animation (GIF, animated WebP or APNG), where it appears, and whether it is in front
  of you or behind you.
- An animation can last as long as you hold the gesture, and a reaction can be a two-step combo
  (one gesture, then another).
- Instead of an animation, a reaction can show a text sticker ("BRB") or be a laser pointer or air
  pen that follows your fingertip.
- You set them up in `reactions/reactions.json` in your copy of CamStudio, then build and reload.
  Three examples are included. **[The reactions guide](reactions/README.md)** explains every option.
- All reactions start switched off. Hold the gesture for half a second to play one.
- They don't play while you are vanished, frozen or in privacy mode.

### Privacy screen style

**Choice:** Heavy blur · Black

What [Privacy](#privacy-panic-button) shows: a very strong blur of your camera (people can tell
you're there but not what you're doing), or plain black.

---

## Keyboard shortcuts

| Shortcut | Action |
|---|---|
| Alt+Shift+H | Privacy on/off (H for "hide") |
| Alt+Shift+F | Freeze / unfreeze camera |
| Alt+Shift+K | Freeze / unfreeze shared screen |
| Alt+Shift+U | Save a snapshot |

They work while the browser window is focused. The popup always shows the shortcut that is
really set, or **No shortcut** if there is none.

These keys were chosen because they are free in Chrome, Edge and Brave, and in Google Meet, Teams
and Zoom on the web, so they don't replace anything you already use. (Chrome uses Alt+Shift+P and
Alt+Shift+D for tab groups and duplicating tabs; Teams and Zoom use Alt+Shift+S.)

To change a shortcut, open `chrome://extensions/shortcuts` (Edge: `edge://extensions/shortcuts`,
Brave: `brave://extensions/shortcuts`). If another extension already uses a key, the browser leaves
ours unset, and you can pick a different one there.

On a Mac, Alt is the **Option** key.

---

## The pill on the page

CamStudio shows nothing on the call tab about what it is doing: no "Privacy on", "Frozen" or
"Vanished" message. If you share your screen, such a message could give away what you did. The
popup always shows the current state.

A small pill appears at the top right of the call tab only when you need to act:

- the **background capture countdown** ("step out of frame") and *Background captured*;
- **Screen in camera** with the **Choose screen** button, the only way to open Chrome's screen picker.

While you share your screen (or Screen in camera is showing one), even the countdown is hidden;
only the Choose screen button stays.

---

## Which sites it works on

CamStudio works on any website that uses your camera through the browser.

| Site | Status |
|---|---|
| webcamtests.com and similar test pages | Tested, all features work |
| Google Meet | All features. Meet's stricter page security (Trusted Types) is handled; please report anything that doesn't work. |
| Microsoft Teams on the web | All features. Teams blocks the AI models in the page, so CamStudio runs them in its own invisible helper frame; the outline around you may update a little less often than on Meet. Effects slow down if the Teams tab is in the background. |
| Jitsi (meet.jit.si), others | Expected to work. Please report what you find. |
| Desktop apps (Zoom app, Teams app) | Not supported. A browser extension only sees browser tabs. |

---

## Privacy and data

- All processing (background removal, hand tracking, effects) happens on your computer.
- Nothing is sent anywhere. The extension needs only the `storage` permission, for your settings.
- Your background image is stored in the extension's local storage on your computer.
- A captured room background is kept **in memory only**, for 10 minutes at most, and deleted when
  the camera stops.
- The two AI models are downloaded once from Google's MediaPipe servers when you run
  `npm install`, then bundled into the extension.

---

## Troubleshooting

**Reading the logs.**

- Call tab: press **F12**, open **Console**, type `CamStudio` in the filter box, and make sure
  Info messages are shown. With **Finger snap to vanish** on you'll see messages such as
  `Snap tracking enabled`, `hand detected`, `pinch started`, `Snap detected` and
  `Peace sign recognised`.
- Extension errors: `chrome://extensions` > CamStudio > **Errors** (only shown if there are any).
- Popup: right-click inside the popup > **Inspect** > Console.

**Two copies installed.**
Only the first one does anything (the console says so). Remove the duplicate in `chrome://extensions`.

---

## For developers

### Commands

| Command | What it does |
|---|---|
| `npm install` | Install dependencies, copy MediaPipe's wasm files, download the models |
| `npm run build` | Build the extension into `dist/` |
| `npm run dev` | Rebuild on every save (then click reload on the extension card and reload the call tab) |
| `npm run typecheck` | Check TypeScript types without building |
| `npm run setup` | Re-copy wasm files and re-download missing models |
| `npm run reactions:check` | Check `reactions/reactions.json` without building |

### How it works

```
 website calls getUserMedia()
            │
            ▼
 src/inject/index.ts        replaces getUserMedia / getDisplayMedia in the page
            │
            ▼
 Pipeline (per camera)      every frame: pick live / frozen / privacy / vanished,
   ├─ Segmenter             MediaPipe: where are you in the picture
   ├─ SnapDetector          MediaPipe: hand landmarks → snap / peace sign
   ├─ Compositor            paints mirror, background, tile, privacy
   ├─ SnapEffect            dust / fade animation
   └─ Reactions             hand landmarks → your gesture → your animation on top
            │
            ▼
 canvas.captureStream()     the website receives this stream instead of the camera
```

- The page script (`inject.js`, MAIN world) cannot use extension APIs, so
  `src/content/bridge.ts` (isolated world) passes settings and commands to it with
  `window.postMessage`.
- All settings live in `chrome.storage.local`. The popup, the shortcuts (service worker) and every
  open page read and write the same object, defined in `src/shared/settings.ts`.
- If anything fails while setting up, the site gets the original camera, so CamStudio can never
  break a call.
- MediaPipe loads its wasm glue code with a `<script>` tag. Sites that enforce Trusted Types
  (such as Meet) block plain script addresses, so `src/inject/trusted-urls.ts` creates one named
  policy, `camstudio`, that vouches only for the extension's own `wasm/` files and its frame-timer
  worker. It is active only while a model loads, and no page-wide default policy is created.
- Some sites (Microsoft Teams) refuse that policy and also block WebAssembly in the page. There,
  `src/inject/ai-frame-client.ts` adds one invisible 1x1 frame that belongs to the extension
  (`src/ai-frame/`), where the site's rules don't apply. The page sends it a small copy of each
  camera frame; inside it, each model runs in its own worker and sends back the person mask or the
  hand landmarks about a frame later. The decision is made once per page, and on every other site
  the models run in the page as before.
- Reactions are set up in `reactions/reactions.json` (ignored by git, so personal files never
  conflict with updates). At build time `scripts/reactions.mjs` checks it and writes a cleaned-up
  copy plus the animations to `dist/reactions/`. In the page, the hand tracker passes every reading
  to `src/inject/reactions.ts`, which matches it against the rules (`src/inject/reaction-rules.ts`)
  and draws the animation, decoded frame by frame with `ImageDecoder` (video files would be
  blocked on Meet and Teams).

### Where to change things

| I want to change... | File |
|---|---|
| Add or rename a setting | `src/shared/settings.ts` |
| How a frame looks (blur, tile, privacy) | `src/inject/compositor.ts` |
| Which frame is shown (live/frozen/privacy) | `src/inject/pipeline.ts` |
| Person cutout quality / model | `src/inject/segmenter.ts` |
| How MediaPipe models are loaded | `src/inject/mp-queue.ts`, `src/inject/trusted-urls.ts` |
| Which models and model options are used | `src/shared/ai-models.ts` |
| Running the models on sites that block them (Teams) | `src/inject/ai-frame-client.ts`, `src/ai-frame/*` |
| Camera + screen-share interception | `src/inject/index.ts` |
| Screen in camera source and its freeze | `src/inject/screen-source.ts` |
| Snap and peace sign detection thresholds | `src/inject/gesture.ts` |
| Reaction gestures: presets, thresholds, hold timing | `src/shared/gesture-presets.json`, `src/inject/reaction-rules.ts` |
| Reaction drawing (placement, front/behind, fades) | `src/inject/reactions.ts` |
| Checking and bundling `reactions.json` | `scripts/reactions.mjs`, `reactions/reactions.schema.json` |
| Vanish / return animation | `src/inject/snap-effect.ts` |
| Saved room background | `src/inject/background-capture.ts` |
| On-page preview window (and Float) | `src/inject/preview.ts` |
| Countdown pill and "Choose screen" button | `src/content/badge.ts`, `src/content/bridge.ts` |
| Screen share: freeze, camera tile, privacy | `src/inject/screen-pipeline.ts` |
| Frame timer / track lifecycle helpers | `src/inject/stream-utils.ts` |
| Which pipelines are alive | `src/inject/registry.ts` |
| Popup controls and look | `src/popup/*` |
| Shortcuts | `manifest.json` + `src/background/service-worker.ts` |
| Build steps | `scripts/build.mjs` |

`src/studio/` contains a standalone test page that is not included in the build yet.

### Contributing

- Branch from `master` using `feature/...`, `fix/...` or `docs/...` names.
- Write commit messages as `type(scope): summary`, for example `fix(popup): ...`.
- Run `npm run typecheck` and `npm run build` before opening a pull request, and say which sites
  you tested on.
