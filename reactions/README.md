# Reactions: your own gesture + animation

Make a gesture on camera, and a short animation plays on your video for everyone in the call to see.
For example: a thumbs up sends confetti across your picture, and an "L" with your thumb and index
finger makes hearts float up from your hand.

Reactions are **personal**. You add them to your own copy of CamStudio, build it, and load it in
your browser. Your animations and your settings file stay on your computer and out of git, so
pulling CamStudio updates never conflicts with them.

---

## Contents

- [Quick start](#quick-start)
- [The reactions file](#the-reactions-file)
- [Gestures](#gestures)
- [Animations](#animations)
- [Using it in a call](#using-it-in-a-call)
- [Troubleshooting](#troubleshooting)
- [Contributing](#contributing)

---

## Quick start

You need the CamStudio source code and Node.js (see [Install](../README.md#install) in the main
README).

1. **Make your file.** Copy `reactions.example.json` in this folder to `reactions.json`:
   ```
   cp reactions/reactions.example.json reactions/reactions.json
   ```
   (On Windows without Git Bash: `copy reactions\reactions.example.json reactions\reactions.json`.)
2. **Add your animation.** Put your GIF, animated WebP or APNG in this `reactions` folder, for
   example `reactions/party.gif`.
3. **Add a reaction** to `reactions/reactions.json`:
   ```json
   {
     "name": "Party",
     "gesture": "thumbs_up",
     "clip": "party.gif",
     "seconds": 3
   }
   ```
4. **Build:**
   ```
   npm run build
   ```
   The build checks your file first. If something is wrong, it tells you exactly what and where.
5. **Load it:** open `chrome://extensions` (or `edge://extensions`, `brave://extensions`), click
   the reload icon on the CamStudio card, and reload your call tab.
6. **Switch it on:** open the CamStudio popup. Your reaction is listed under **Reactions**. Turn it
   on, then hold the gesture in front of your camera for half a second.

Without a `reactions.json`, the build uses `reactions.example.json`, so the two example reactions
(Confetti and Hearts) are there to try straight away.

---

## The reactions file

`reactions/reactions.json` is a list of reactions:

```json
{
  "$schema": "./reactions.schema.json",
  "reactions": [
    { "name": "Confetti", "gesture": "thumbs_up", "clip": "examples/confetti.gif", "seconds": 2.5 },
    { "name": "Hearts", "gesture": { "fingers": { "thumb": "up", "index": "up", "middle": "down", "ring": "down", "pinky": "down" } },
      "clip": "examples/hearts.webp", "placement": "near-hand", "size": 0.35 }
  ]
}
```

Keep the `"$schema"` line. With it, VS Code (and other editors) suggest the field names and values
as you type, and underline mistakes.

| Field | Required | What it does | Default |
|---|---|---|---|
| `name` | yes | Shown in the popup. Each reaction needs a different name. | |
| `gesture` | yes | A [ready-made gesture](#ready-made-gestures) such as `"thumbs_up"`, or [your own finger rule](#your-own-finger-rule). | |
| `clip` | yes | Your animation file, relative to the `reactions` folder. `.gif`, `.webp`, `.png` or `.apng`. | |
| `seconds` | no | How long it shows (0.5 to 10). Shorter animations loop to fill the time. | Plays the animation once (1–5 s) |
| `placement` | no | Where it appears: `full`, `center`, `top-left`, `top-right`, `bottom-left`, `bottom-right`, or `near-hand` (follows your hand). | `full` |
| `layer` | no | `front` draws it over you. `behind` puts it behind you: you stay in front of the animation, like a moving background. | `front` |
| `size` | no | Width as a fraction of the picture, 0.05 to 1. Not used for `full`. | 0.6 for `center`, 0.35 for corners, 0.3 for `near-hand` |
| `holdSeconds` | no | How long you must hold the gesture before it plays (0.2 to 3). Longer = fewer accidents. | 0.5 |

`full` covers the whole picture (an animation with a different shape is cropped at the edges, not
stretched).

---

## Gestures

### Ready-made gestures

| Name | How to make it |
|---|---|
| `thumbs_up` | Fist with the thumb pointing up |
| `thumbs_down` | Fist with the thumb pointing down |
| `open_palm` | All five fingers stretched out |
| `fist` | All four fingers folded (thumb anywhere) |
| `point_up` | Only the index finger up |
| `rock` | Index and little finger up, middle and ring folded |
| `call_me` | Thumb and little finger out, the other three folded |
| `ok` | Thumb and index fingertips touching, the other three up |

The peace sign is not in the list: CamStudio uses it to bring you back after you vanish.

### Your own finger rule

Describe the gesture by saying what each finger does:

```json
"gesture": {
  "fingers": { "thumb": "up", "index": "up", "middle": "down", "ring": "down", "pinky": "down" }
}
```

- Each finger is `"up"` (stretched out), `"down"` (folded) or `"any"`. A finger you leave out
  counts as `"any"`.
- Optional `"thumbPoints": "up"` or `"down"`: which way the thumb points.
- Optional `"touching": ["thumb", "index"]`: two fingertips that touch.
- Set at least three fingers to `up` or `down`. Looser rules would match almost any hand, so the
  build refuses them.

Examples:

| Gesture | Rule |
|---|---|
| "L" shape | `{ "fingers": { "thumb": "up", "index": "up", "middle": "down", "ring": "down", "pinky": "down" } }` |
| Three fingers up | `{ "fingers": { "index": "up", "middle": "up", "ring": "up", "pinky": "down" } }` |
| Pinch (thumb + index), others folded | `{ "fingers": { "middle": "down", "ring": "down", "pinky": "down" }, "touching": ["thumb", "index"] }` |

### When two gestures look alike

If your hand matches more than one of your reactions, the **more specific** rule wins. A thumbs up
also counts as a fist (a fist allows any thumb), but `thumbs_up` asks for more, so with both
switched on a thumbs up plays the thumbs-up reaction. Two reactions with exactly the same gesture
are refused by the build.

Avoid a rule where the thumb and **middle** finger touch if you use "Finger snap to vanish": that is
how a snap starts. The build warns you about it.

---

## Animations

- **Formats:** GIF, animated WebP or APNG. Transparent backgrounds work, so stickers (hearts,
  stars, text) float over your video. Animated WebP gives the smoothest transparent edges; GIF
  edges are hard (on or off).
- **Size:** keep it under 5 MB (the build warns above that). 2–3 seconds, around 480 pixels wide,
  10–20 frames per second is plenty. CamStudio stores at most 90 frames per animation, 480 pixels
  wide.
- **Videos (MP4 and others) are not played directly.** Call sites such as Meet and Teams block
  video files inside their pages, so CamStudio decodes animated images instead, which works
  everywhere. Convert your video first, as shown below.

### Converting a video

With [ffmpeg](https://ffmpeg.org/download.html) installed:

```bash
# MP4 -> animated WebP (recommended): first 3 seconds, 15 fps, 480 px wide
ffmpeg -i input.mp4 -t 3 -vf "fps=15,scale=480:-1" -c:v libwebp -q:v 70 -loop 0 -an reactions/my-clip.webp

# MP4 -> GIF with good colours
ffmpeg -i input.mp4 -t 3 -vf "fps=15,scale=480:-1:flags=lanczos,split[a][b];[a]palettegen[p];[b][p]paletteuse" -loop 0 reactions/my-clip.gif
```

Use `-ss 5` before `-i` to start 5 seconds into the video.

### Whose animation is it?

Reactions are drawn into your video, so everyone in the call sees them. Use animations you made or
are allowed to use. They never leave your computer except as part of your video.

---

## Using it in a call

- The popup's **Reactions** section lists your reactions with the gesture under each name. All
  start **switched off**; turn on the ones you want.
- Hold the gesture steady for half a second (or your `holdSeconds`). One reaction plays at a time.
- The same reaction doesn't play again until you have dropped the gesture and made it again, with
  a one-second pause between reactions.
- Reactions don't play while you are vanished, while your camera is frozen, or in privacy mode.
- They work with every background, layout and site CamStudio supports, including Meet and Teams.
  A reaction placed `behind` you uses the same person cut-out as background blur.
- Hand tracking uses some CPU. It only runs while at least one reaction (or the snap) is on.

---

## Troubleshooting

Open the call tab's console (F12 → Console, filter `CamStudio`) while you try:

| You see | Meaning |
|---|---|
| `Reactions available: ...` | The list loaded. If yours is missing, rebuild and reload the extension. |
| `Reaction "X" ready (N frames, ...)` | The animation decoded and the reaction is switched on. |
| `Reaction "X": ... seen, keep holding` | Your gesture was recognised; keep holding it. |
| `Reaction "X" triggered` | It played. |
| `could not load its animation` | The file is damaged or not really the format its name says. |

- **The gesture isn't recognised:** use good, even light; keep your whole hand in the picture,
  not at the very edge, with your palm facing the camera. Try a ready-made gesture first, to tell
  a tricky rule from a tracking problem.
- **It plays by accident:** make the rule stricter (set more fingers to `up`/`down`), or raise
  `holdSeconds` to 1.
- **The build fails:** the message names the reaction and the field. `npm run reactions:check`
  checks the file without building.
- **The animation is choppy:** make the file smaller (fewer frames, narrower).

---

## Contributing

CamStudio is open source, and improvements to reactions are welcome as pull requests:

- **A new ready-made gesture:** add it to `src/shared/gesture-presets.json` (a name, a label and
  its finger rule), add the name to the `preset` list in `reactions/reactions.schema.json` (the
  build checks the two match), and describe how to make it in the table above.
- **Better recognition:** the measurements and thresholds are at the top of
  `src/inject/reaction-rules.ts`. Drawing and timing are in `src/inject/reactions.ts`, and the
  build checks in `scripts/reactions.mjs`.
- **Personal animations are not added to the repository.** They stay in your own `reactions`
  folder, which keeps the project small and free of copyright questions. The two examples in
  `reactions/examples` were drawn for CamStudio and can be used freely.

Please say which gestures, sites and browsers you tested when you open a pull request.
