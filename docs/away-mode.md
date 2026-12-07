# Away Mode: design proposal

**Status:** proposal, not built yet. Feedback welcome before any code lands.
**Owner:** Nakshatra (agent / AI features). Camera and gesture code stays Sehaj's area and is not changed.

## The idea

You snap and vanish. Today the camera hides, but you are still "in" the meeting: your mic is live,
and when you come back you have no idea what you missed. Away Mode fills that gap:

1. **Snap → away.** You vanish as today, and your mic is muted.
2. **While away.** CamStudio listens to the meeting (the other people, not you), transcribes it on
   your computer, and sends you a notification if your name comes up or someone asks you something.
3. **Peace sign → back.** You reappear, your mic returns to how it was, and a small panel on the call
   tab shows a catch-up: what was said, questions for you, and tasks given to you.

Away Mode reacts to the existing `snapHidden` setting, so it works with the snap, the peace sign,
the popup's **Vanish now** button and any future trigger.

## Principles

- **Nothing leaves the computer.** Speech-to-text and summaries run locally. No audio or text is uploaded.
- **Opt-in, per call.** It only listens after you click **Arm Away Mode** on that call tab. Chrome
  requires that click anyway before an extension can capture a tab's audio.
- **Always visible to you.** The CamStudio toolbar icon shows a badge, and the popup says *Away Mode:
  listening*, whenever audio is being transcribed. Nothing is drawn on the call tab, which others
  could see if you share your screen.
- **Nothing kept.** The transcript lives in memory only and is deleted when you close the catch-up
  panel or the tab. Nothing is saved to disk.
- **Others' consent.** Transcribing other people may need their consent where you live. The README
  will say so, and the popup will suggest telling the meeting.
- **No change to the camera pipeline.** Away Mode lives in its own folder and only *reads* `snapHidden`.
  The one exception is the mic mute, a small change in `src/inject/index.ts` (step 1 below).

## How it works

```mermaid
flowchart LR
  subgraph Tab["Call tab (Meet, Teams, ...)"]
    inject["inject.js<br/>mutes your mic while away"]
    overlay["Catch-up panel<br/>+ toolbar badge"]
  end
  popup["Popup<br/>Arm Away Mode"] -- "stream id (needs the click)" --> sw
  sw["Service worker<br/>watches snapHidden"] -- "start / pause / stop" --> off
  subgraph off["Offscreen document"]
    cap["Tab audio capture<br/>(+ plays it back to you)"] --> stt["Whisper worker<br/>speech → text"]
    stt --> det["Detector<br/>name, questions, tasks"]
    det --> sum["Summarizer"]
  end
  det -- "mention / question" --> note["Chrome notification"]
  sum -- "catch-up" --> overlay
```

**Hearing the meeting.** `chrome.tabCapture` records the call tab's *audio output*, which is everyone
else, not your own mic. Chrome's documented Manifest V3 pattern runs the capture in an
[offscreen document](https://developer.chrome.com/docs/extensions/reference/api/offscreen): the
popup click produces a stream id, and the offscreen document opens the stream and keeps running
after the popup closes. Capturing a tab silences it for the user, so the offscreen document plays the
audio back to the speakers.

This is deliberately *not* done inside the call page: Meet's page security already blocks MediaPipe
there, and the page can't hear the meeting when you wear headphones.

**Speech to text.** [Whisper](https://huggingface.co/onnx-community/whisper-base) through
[Transformers.js](https://huggingface.co/docs/transformers.js), in a Web Worker inside the offscreen
document. Audio is cut into short chunks at pauses and transcribed only while you are away. English
first; `whisper-tiny` (~40 MB) or `whisper-base` (~75 MB). Extension pages may run WebAssembly, so
Meet's restrictions don't apply here.

**Name and question alerts.** Simple and predictable first: your name and nicknames (set in the popup)
matched in the transcript, plus questions near your name ("Nakshatra, can you…?"). One
notification per mention, with a few seconds of context and a short cooldown.

**Catch-up summary.** Chrome's built-in [Summarizer API](https://developer.chrome.com/docs/ai/summarizer-api)
runs on-device (Chrome 138+). It needs a capable machine (more than 4 GB of GPU memory, or 16 GB of RAM;
22 GB of free disk for the one-time model download), so there is a fallback: the panel shows the
detected mentions and questions plus the transcript, with no AI summary.

## Settings it adds

| Setting | Default | Meaning |
|---|---|---|
| `awayMode` | off | Feature switch (shows the Arm button) |
| `awayMuteMic` | on | Mute the mic while vanished |
| `awayName` | "" | Your name and nicknames, comma-separated |
| `awaySummary` | on | Build a catch-up summary when you return |

## New permissions

`tabCapture` (record the call tab's audio), `offscreen` (run the capture and Whisper) and
`notifications` (mention alerts). Chrome asks existing users to accept new permissions on update.

## Files

```
src/away/
  controller.ts     service worker side: follows snapHidden, starts/pauses/stops listening
  offscreen.html/ts capture, playback, chunking
  whisper.worker.ts speech to text
  detector.ts       name / question / task matching
  summary.ts        Summarizer API with fallback
  catchup.ts        the catch-up panel on the call tab (built without innerHTML, for Meet)
```

## Plan: small pull requests, each testable on its own

1. **Mute the mic while vanished.** *(Built: `src/inject/mic-guard.ts`.)* Every mic track the site
   receives gets its own `enabled` property, so the site's own mute and ours are kept apart: the mic
   is live only when the site wants it on and you are not away. Muting yourself in Meet, then
   vanishing and returning, leaves you muted. The site still shows you as unmuted; it just receives
   silence. Only pages where your camera runs are affected.
2. **Capture plumbing.** Arm button, tab capture, offscreen document, playback, toolbar badge. No
   transcription yet; proves capture survives a hidden tab and a closed popup.
3. **Transcription.** Whisper worker; transcript visible in a debug view.
4. **Alerts.** Name and question detection with notifications.
5. **Catch-up panel.** Summary on return, with the fallback.

## Questions for Sehaj

1. Is it OK to add the three permissions above?
2. Bundle the Whisper model in the extension (bigger download, works offline) or download it on first
   use (smaller extension, one-time fetch from Hugging Face)?
3. The mic mute in step 1 touches `inject/index.ts`. Happy for me to make that change, or would you
   rather do it?
4. Any preference on where the catch-up panel appears: next to the preview tile, or centred?
