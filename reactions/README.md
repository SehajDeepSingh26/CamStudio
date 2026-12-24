# Reactions: your own gesture + animation

Make a gesture on camera, and a short animation plays on your video for everyone in the call to see.
For example: a thumbs up sends confetti across your picture, an "I love you" sign 🤟 makes hearts float
up from your hand, a wave says "Hi!", and an open palm holds a fireball that explodes when you close your fist.
A reaction can also be a text sticker ("BRB", "+1").

CamStudio comes with a ready-made set in `reactions.json` (sad, fireball, idea, rock on, perfect,
power up, hi, pray and clap) and its animations, so it works straight after a build. Change it
freely in your own copy. Any new animation you add to this folder stays on your computer and out
of git.

---

## Contents

- [Quick start](#quick-start)
- [The reactions file](#the-reactions-file)
- [Gestures](#gestures)
- [Hold and combos](#hold-and-combos)
- [Text stickers](#text-stickers)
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

Without a `reactions.json`, the build uses `reactions.example.json`, so the three example reactions
(Confetti, Hearts and the Fireball combo) are there to try straight away.

---

## The reactions file

`reactions/reactions.json` is a list of reactions:

```json
{
  "$schema": "./reactions.schema.json",
  "reactions": [
    { "name": "Confetti", "gesture": "thumbs_up", "clip": "examples/confetti.gif", "seconds": 2.5 },
    { "name": "Hearts", "gesture": "love_you", "clip": "examples/hearts.webp", "placement": "near-hand", "size": 0.35 },
    { "name": "Fireball", "gesture": "open_palm", "clip": "examples/fireball.webp", "seconds": "hold",
      "placement": "near-hand", "size": 0.3,
      "then": { "gesture": "fist", "clip": "examples/boom.webp", "placement": "full" } }
  ]
}
```

Keep the `"$schema"` line. With it, VS Code (and other editors) suggest the field names and values
as you type, and underline mistakes.

| Field | Required | What it does | Default |
|---|---|---|---|
| `name` | yes | Shown in the popup. Each reaction needs a different name. | |
| `gesture` | yes | A [ready-made gesture](#ready-made-gestures) such as `"thumbs_up"`, or [your own finger rule](#your-own-finger-rule). | |
| `clip` | one of `clip`, `text` | Your animation file, relative to the `reactions` folder. `.gif`, `.webp`, `.png` or `.apng`. | |
| `text` | | A [text sticker](#text-stickers) instead of an animation, e.g. `"BRB"` (up to 40 characters, emoji welcome). | |
| `color` | no | Sticker colour, like `"#ff3b6b"`. Only for `text`. | purple |
| `seconds` | no | How long it shows (0.5 to 10). Shorter animations loop to fill the time. `"hold"` = for as long as you hold the gesture (see [Hold and combos](#hold-and-combos)). | Plays the animation once (1–5 s) |
| `placement` | no | Where it appears: `full`, `center`, `top-left`, `top-right`, `bottom-left`, `bottom-right`, `near-hand` (follows your hand), or `fingertip` (sits on your index fingertip and follows it). | `full` |
| `layer` | no | `front` draws it over you. `behind` puts it behind you: you stay in front of the animation, like a moving background. | `front` |
| `size` | no | Width as a fraction of the picture, 0.05 to 1. Not used for `full`. | 0.6 for `center`, 0.35 for corners, 0.3 for `near-hand`, 0.2 for `fingertip` |
| `holdSeconds` | no | How long you must hold the gesture before it plays (0.2 to 3). Longer = fewer accidents. | 0.5 |
| `then` | no | A second gesture and animation, for a [combo](#hold-and-combos). | |
| `also` | no | More animations shown [at the same time](#more-animations-at-once): one, or a list of up to 3. | |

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
| `ok` | Thumb and index fingertips touching, the other three up, shown to the camera (a hand seen side-on doesn't count). One hand only: while a two-hand reaction is on, it waits until no second hand has been seen for a second (each hand of a 🙏 can look like an OK) |
| `love_you` | "I love you" 🤟: thumb, index and little finger out, middle and ring folded |
| `wave` | 👋 An open hand waving side to side (left, right, left), from the elbow or just the wrist. A moving gesture: it can't be held (`"seconds": "hold"`) or be a combo's second step. It takes over from a held open-hand reaction, so raising your open hand to wave may start the fireball for a moment, then "Hi" replaces it. A held reaction with folded fingers (rock on) stays: shaking a 🤘 is not a wave |
| `pray` | 🙏 Both hands up, palms pressed together. Hold it like any gesture. Hands brought into view already pressed together often look like one hand seen side-on to the tracker, so a single upright hand side-on counts too |
| `clap` | 👏 Clap twice: your palms meet and part, two times within about 1.5 seconds. Off-centre claps (palm to the middle of the other hand) count too. A moving gesture, like `wave` |

`pray` and `clap` use **both hands**. While a reaction with one of them is switched on, the hand
tracker follows two hands instead of one, which costs a little more only while both are in view.
While your hands are close together, only the two-hand reactions can play: open palm, wave and the
other one-hand reactions wait, so they can't take over while you clap or press your palms together.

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
- Optional `"touching": ["thumb", "index"]`: two fingers whose ends touch (a fingertip against the
  other's tip or last joint, so crossed fingers count). They must meet out in front of your
  knuckles, so a thumb tucked over the fingers of a fist doesn't count as touching.
- Set at least three fingers to `up` or `down`. Looser rules would match almost any hand, so the
  build refuses them.

Examples:

| Gesture | Rule |
|---|---|
| "L" shape | `{ "fingers": { "thumb": "up", "index": "up", "middle": "down", "ring": "down", "pinky": "down" } }` |
| Three fingers up | `{ "fingers": { "index": "up", "middle": "up", "ring": "up", "pinky": "down" } }` |
| Thumb touching the ring finger, index + middle up | `{ "fingers": { "index": "up", "middle": "up" }, "touching": ["thumb", "ring"] }` |

### When two gestures look alike

If your hand matches more than one of your reactions, the **more specific** rule wins. A thumbs up
also counts as a fist (a fist allows any thumb), but `thumbs_up` asks for more, so with both
switched on a thumbs up plays the thumbs-up reaction. Touching fingers are the clearest sign of all,
so a rule with `touching` wins over any rule without it.

Two reactions may use the same gesture (for example two alternatives for an open palm), but only one
of them can be on at a time: switching one on in the popup switches the other off. The build reminds
you which ones share a gesture.

Pick gestures that differ in **at least two fingers**. If two of your reactions differ by only one
finger (for example 👍 and the "L", which differ only by the index finger), a single misread finger
plays the wrong one, so the build warns you. 👍 and 👎 are fine together: turning your hand over is
hard to misread.

**With "Finger snap to vanish" on:** a snap starts with your thumb out and pressed against your middle
fingertip, which from the side looks just like a thumbs up. While CamStudio sees that, reactions
wait (and for a moment after), so the snap always wins. A rule where the thumb and middle finger
touch therefore never plays while the snap is on; the build warns you about it.

---

## Hold and combos

### Hold: as long as you keep the gesture

With `"seconds": "hold"`, the animation stays while you keep making the gesture and fades out about
half a second after you stop (at most 10 seconds). Short animations loop. With `"placement":
"near-hand"` it moves with your hand, like holding something.

### Combos: one gesture, then another

Add `then` to a reaction to give it a second step. Make the second gesture while the first animation
plays, or within 2 seconds after it ends, and the second animation replaces the first:

```json
{
  "name": "Fireball",
  "gesture": "open_palm",
  "clip": "examples/fireball.webp",
  "seconds": "hold",
  "placement": "near-hand",
  "size": 0.3,
  "then": { "gesture": "fist", "clip": "examples/boom.webp", "placement": "full" }
}
```

Hold your palm open: a fireball sits on your hand. Close your hand into a fist: **boom** across the
whole picture. If you don't make the second gesture, nothing more happens.

The second gesture belongs to the combo: while the combo waits for it, and after the boom until you
open your hand again, it starts no other reaction (so a fist reaction like an aura doesn't follow the
boom while you are still holding the fist).

`then` takes the same fields as a reaction (`gesture`, `clip`, `seconds`, `placement`, `layer`,
`size`, `holdSeconds`), except `name` and another `then`, plus:

| Field | What it does | Default |
|---|---|---|
| `within` | Seconds after the first animation ends that the second gesture still counts (0.5 to 10). | 2 |
| `holdSeconds` | How long to hold the second gesture (0.1 to 3). Short, because it is a quick move. | 0.15 |

- The second gesture must differ from the first. It may be the same as another reaction's gesture:
  right after the first step, the combo gets it.
- A combo costs no more than two separate reactions: the same hand tracking, two animations.

### More animations at once

`also` shows more animations (or texts) together with the first, for as long as it plays. For
example, concert lights behind you and a dancing dog in one corner:

```json
{
  "name": "Rock on", "gesture": "rock", "clip": "examples/stage-lights.webp", "seconds": 3,
  "placement": "full", "layer": "behind",
  "also": { "clip": "dog-dance.webp", "placement": "bottom-right", "size": 0.15 }
}
```

For a dog in both corners, give a list (up to 3):

```json
"also": [
  { "clip": "dog-dance.webp", "placement": "bottom-left", "size": 0.15 },
  { "clip": "dog-dance.webp", "placement": "bottom-right", "size": 0.15 }
]
```

Each one takes `clip` (or `text` and `color`), `placement`, `layer` and `size`. Their timing comes
from the reaction they belong to.

---

## Text stickers

Drawn by CamStudio itself: no file to make, and they cost almost nothing to show.

```json
{ "name": "BRB", "gesture": "point_up", "text": "BRB" },
{ "name": "Nice", "gesture": "ok", "text": "Nice! 👌", "color": "#00b894", "placement": "top-right" }
```

The text pops in on a rounded label, shows for 2.5 seconds (or `seconds`), and works with
`placement` (default `center`), `size`, `"seconds": "hold"` and combos. With `near-hand` it sits just
above your hand, with `fingertip` just above your index fingertip. On a light `color` the letters turn dark so they stay readable.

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

### Example animations

All drawn for CamStudio, free to use. Point `clip` at `examples/<file>`.

| File | What it is | Good with |
|---|---|---|
| `confetti.gif` | Confetti falling across the picture | `full` |
| `hearts.webp` | Hearts floating up | `near-hand` |
| `hearts-gather.webp` / `heart-burst.webp` | Hearts spiral into a beating heart / a burst of hearts | combo: `near-hand` + `"hold"`, then `full` |
| `fireball.webp` / `boom.webp` | A fireball / an explosion | combo: `near-hand` + `"hold"`, then `full` |
| `shield.webp` / `shatter.webp` | A force-field bubble / its pieces flying apart | combo: `near-hand` + `"hold"`, then `near-hand` |
| `lightbulb.webp` | A lightbulb switching on ("I have an idea") | `fingertip` with `point_up` |
| `stage-lights.webp` | Concert lights and lightning | `full` + `"layer": "behind"` |
| `phone.webp` | A ringing phone, "CALL ME!" | `near-hand` |
| `perfect.webp` | A "PERFECT!" stamp | a corner |
| `aura.webp` | Golden flames around your head and shoulders | `full` + `"layer": "behind"` + `"hold"` |
| `hi.webp` / `bye.webp` | "Hi!" / "Bye!" speech bubbles | `near-hand` or a corner |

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
- Hold the gesture steady for half a second (or your `holdSeconds`). A moving hand doesn't start a
  reaction (so waving, or moving your hand into place, never sets one off by accident). One reaction
  plays at a time.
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
| `Reaction "X" ready (N frames, ...)` | The animation decoded and the reaction is switched on. (`text "..."` for a text sticker.) |
| `Reactions: hand reads thumb up, index down, ...` | What CamStudio sees your fingers doing (shown when it changes). Compare it with your rule to see which finger is misread. |
| `Reactions: snap pinch seen, reactions wait` | Your hand looked like the start of a snap, so reactions paused. |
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
  folder, which keeps the project small and free of copyright questions. Everything in
  `reactions/examples` was drawn for CamStudio (with code) and can be used freely; see
  [Example animations](#example-animations).

Please say which gestures, sites and browsers you tested when you open a pull request.
