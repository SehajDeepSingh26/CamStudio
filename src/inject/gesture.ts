/**
 * Finger-snap detector. MediaPipe tracks one hand and a small state machine reads a snap as three
 * things in a row:
 *   1. LOADED   thumb tip and middle fingertip pressed together, steadily (a snap is "cocked").
 *   2. RELEASED the pinch opens FAST. A slow open is just relaxing your hand, so it is ignored.
 *   3. CONFIRMED the middle finger whips in toward the palm (or the hand blurs out of tracking,
 *               which happens at the speed of a real snap).
 * A snap moves the fingers, not the arm: the cocked hand must be held still, and a hand that vanishes
 * while it was moving, or at the edge of the picture, was carried out of view, so it isn't a snap.
 * To come back, make a peace sign (index and middle finger straight and apart, ring and pinky folded)
 * and hold it for about half a second. While you are visible only the snap is listened for; while you
 * are hidden only the peace sign is.
 * Index-finger pinches (the "OK" sign) are ignored, because the thumb must be closer to the middle
 * finger than to the index finger. This is a heuristic, not a trained snap model, so the numbers
 * below are the first thing to adjust. Loads lazily and reports failures. On sites that block
 * MediaPipe in the page (Teams) the hand model runs in CamStudio's hidden helper frame; its answers
 * arrive a frame later and are judged with the time their frame was taken, so the timings hold.
 */
import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';
import { HAND_MODEL_FILE, HAND_OPTIONS } from '../shared/ai-models';
import { loadInFrame, sendToFrame, whereToRunAi, type AiResult } from './ai-frame-client';
import { loadOneAtATime } from './mp-queue';

// --- tuning ------------------------------------------------------------------------------
const DETECT_EVERY_MS = 30;     // look for hands on (nearly) every frame; a snap lasts only ~100 ms
const INPUT_WIDTH = 320;        // hands are detected on a small copy of the frame for speed
const PINCH_ON = 0.42;          // thumb-to-middle distance / hand size below this = fingertips touching
const PINCH_OFF = 0.65;         // above this = clearly apart
const MIN_HOLD_MS = 150;        // the pinch must be steady this long before it can count
const MAX_HOLD_MS = 3000;       // pinched longer than this = you are just holding something
const MAX_RELEASE_MS = 220;     // from last pinched frame to clearly open; slower = not a snap
const CONFIRM_MS = 400;         // time allowed after the release to see the finger whip in
const CURL_DROP = 0.2;          // fingertip-to-palm distance must shrink by this fraction
const REQUIRE_CURL = true;      // false = fire on a fast release alone (more sensitive, more false alarms)
const LOST_GRACE_MS = 350;      // hand vanishing right after a steady pinch counts as the snap
const STILL_MAX = 1.5;          // hand sizes per second: the cocked hand must be about this still
const LEAVE_SPEED = 2.5;        // a hand vanishing while moving faster than this was carried out of view
const LEAVE_JUMP = 5;           // ...or this fast over its very last frame
const SPEED_WINDOW_MS = 150;    // how fast the hand moves is measured over this long
const EDGE = 0.02;              // a hand this close to the picture's edge that vanishes has just left it
const COOLDOWN_MS = 1500;       // ignore further snaps for a moment after one fires
const PEACE_HOLD_MS = 450;      // hold the peace sign this long to come back
const PEACE_GRACE_MS = 150;     // tracking may drop out for a frame or two without restarting the hold
const FINGER_UP = 1.3;          // fingertip must be this much farther from the wrist than its middle joint
const FINGER_DOWN = 1.05;       // a folded fingertip is no farther than this
const V_SPREAD = 0.25;          // index and middle fingertips must be at least this far apart (hand sizes)
const DIAGNOSTIC_INTERVAL_MS = 2000;
// -------------------------------------------------------------------------------------------

type Status = 'idle' | 'loading' | 'ready' | 'failed';
type Delegate = 'GPU' | 'CPU';
type Fileset = Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>;
type Phase = 'idle' | 'loaded' | 'released';

/**
 * One reading of the hand, all distances as fractions of the hand's own size. `x`, `y` (the palm's
 * centre) and `size` are in pixels; `edge` = the hand touches the edge of the picture.
 */
interface Sample { mid: number; idx: number; palm: number; peace: boolean; x: number; y: number; size: number; edge: boolean }

type Landmark = { x: number; y: number };

/** What a recognised gesture asks for. */
export type GestureHit = 'snap' | 'peace';

export class SnapDetector {
  status: Status = 'idle';
  lastError = '';

  private model: HandLandmarker | null = null;
  private input = document.createElement('canvas');
  private lastRun = 0;
  private cooldownUntil = 0;
  private wantHands = 1;         // hands to follow: 2 only while a pray / clap reaction is on
  private modelHands = 1;        // what the hand model is set to now
  private changingHands = false; // the model is switching between one and two hands
  private noTwoHands = false;    // switching failed once: stay with one hand
  private primaryAt: Landmark | null = null; // where the hand we follow was, to keep following it
  private lastDiagnosticAt = -Infinity;
  private warnedMissingAssetBase = false;

  private phase: Phase = 'idle';
  private loadedAt = 0;
  private lastPinchAt = 0;
  private releasedAt = 0;
  private refPalm = 0;           // how far the middle fingertip was from the palm while pinching
  private peaceSince = 0;       // when the current peace sign started (0 = not showing one)
  private lastPeaceAt = 0;
  private mustOpen = false;      // after a too-long hold, wait for the fingers to open before listening again
  private inFrame = false;       // the hand model runs in the helper frame, not here
  private frameResults: AiResult[] = []; // answers from the helper frame not judged yet, oldest first
  private recent: { t: number; x: number; y: number }[] = []; // where the palm was lately
  private speed = Infinity;      // how fast the whole hand moves, hand sizes per second (Infinity = not known yet)
  private jump = 0;              // the same over just the last frame
  private atEdge = false;        // the hand touched the edge of the picture when last seen

  /**
   * Every hand reading (null = no hand), for reactions, plus your other hand when two are followed.
   * `t` is when the frame was taken.
   */
  onHand: ((lm: Landmark[] | null, w: number, h: number, t: number, second: Landmark[] | null) => void) | null = null;

  /**
   * Follow one hand, or two (for two-hand reactions like pray and clap). Two hands cost more only
   * while both are in view; snap and peace sign always use the same one hand.
   */
  setHands(n: 1 | 2): void {
    this.wantHands = this.noTwoHands ? 1 : n;
  }

  /**
   * Of the hands seen, the one we follow (the one nearest where it was last time, so a second hand
   * coming into view doesn't take over) and the other one.
   */
  private pick(all: Landmark[][]): [Landmark[] | undefined, Landmark[] | null] {
    if (!all.length) { this.primaryAt = null; return [undefined, null]; }
    let k = 0;
    const at = this.primaryAt;
    if (all.length > 1 && at) {
      const d = (lm: Landmark[]) => Math.hypot(lm[9].x - at.x, lm[9].y - at.y); // middle knuckle
      k = d(all[1]) < d(all[0]) ? 1 : 0;
    }
    this.primaryAt = { x: all[k][9].x, y: all[k][9].y };
    return [all[k], all.length > 1 ? all[1 - k] : null];
  }

  /** Switches the hand model between one and two hands (it takes a moment; frames are skipped meanwhile). */
  private changeHands(): void {
    if (this.changingHands || !this.model) return;
    const n = this.wantHands;
    this.changingHands = true;
    this.model.setOptions({ numHands: n })
      .then(() => {
        this.modelHands = n;
        this.log('info', `[CamStudio] Hand tracking: following ${n === 2 ? 'both hands' : 'one hand'}`);
      })
      .catch((err) => {
        this.noTwoHands = true;
        this.wantHands = this.modelHands;
        this.log('warn', '[CamStudio] Hand tracking: could not follow two hands, staying with one:', err);
      })
      .finally(() => (this.changingHands = false));
  }

  private log(level: 'info' | 'warn', message: string, detail?: unknown): void {
    console[level](message, detail ?? '');
  }

  /** Starts loading in the background; safe to call every frame. */
  ensureLoaded(assetBase: string): void {
    if (this.status !== 'idle') return;
    if (!assetBase) {
      if (!this.warnedMissingAssetBase) {
        this.warnedMissingAssetBase = true;
        this.log('warn', '[CamStudio] Snap tracking cannot load the hand model: extension asset URL is unavailable');
      }
      return;
    }
    this.status = 'loading';
    this.log('info', '[CamStudio] Hand tracking: loading hand model');
    whereToRunAi()
      .then((where) => (where === 'frame' ? this.loadInFrame(assetBase) : loadOneAtATime(() => this.load(assetBase))))
      .then(() => (this.status = 'ready'))
      .catch((err) => {
        this.status = 'failed';
        this.lastError = err instanceof Error ? err.message : String(err);
        this.log('warn', '[CamStudio] Snap gesture unavailable (is models/hand_landmarker.task present? run npm run setup):', err);
      });
  }

  private async loadInFrame(assetBase: string): Promise<void> {
    const info = await loadInFrame(assetBase, 'hand',
      (r) => this.frameResults.push(r),
      (err) => {
        this.status = 'failed';
        this.lastError = err.message;
        this.log('warn', "[CamStudio] Hand tracking stopped (helper frame):", err);
      });
    this.inFrame = true;
    this.log('info', `[CamStudio] Hand tracking: hand model ready (${info.delegate}, in CamStudio's helper frame)`);
  }

  private async load(assetBase: string): Promise<void> {
    const fileset: Fileset = await FilesetResolver.forVisionTasks(assetBase + 'wasm');
    const make = (delegate: Delegate) =>
      HandLandmarker.createFromOptions(fileset, {
        ...HAND_OPTIONS,
        baseOptions: { modelAssetPath: assetBase + HAND_MODEL_FILE, delegate },
      });
    try {
      this.model = await make('GPU');
      this.log('info', '[CamStudio] Hand tracking: hand model ready (GPU)');
    } catch (err) {
      this.log('warn', '[CamStudio] GPU hand tracking unavailable, using CPU:', err);
      this.model = await make('CPU');
      this.log('info', '[CamStudio] Hand tracking: hand model ready (CPU)');
    }
  }

  /** Forget any half-finished gesture (called when snap tracking is switched off). */
  reset(): void {
    this.phase = 'idle';
    this.mustOpen = false;
    this.peaceSince = 0;
    this.recent = [];
  }

  /**
   * Feed the camera picture. While you are visible it listens for a snap, while hidden for a peace
   * sign. Returns what it recognised on this frame, or null. With `snap` false the hand is still
   * tracked (and passed to onHand, for reactions) but snap and peace sign are not listened for.
   */
  update(video: HTMLVideoElement, now: number, hidden = false, snap = true): GestureHit | null {
    if (this.status !== 'ready' || (!this.model && !this.inFrame) || !video.videoWidth) return null;
    if (this.inFrame) return this.updateFromFrame(video, now, hidden, snap);
    if (now < this.cooldownUntil || now - this.lastRun < DETECT_EVERY_MS) return null;
    if (this.modelHands !== this.wantHands) { this.changeHands(); return null; }
    this.lastRun = now;

    const [w, h] = this.drawInput(video);
    let hand: Landmark[] | undefined;
    let second: Landmark[] | null = null;
    try {
      [hand, second] = this.pick(this.model!.detectForVideo(this.input, now).landmarks);
    } catch (err) {
      this.status = 'failed';
      this.lastError = err instanceof Error ? err.message : String(err);
      this.log('warn', '[CamStudio] Hand tracking stopped:', err);
      return null;
    }
    this.onHand?.(hand ?? null, w, h, now, second);
    if (!snap) return null;
    return this.judge(hand ? this.measure(hand, w, h) : null, now, hidden);
  }

  /** Helper-frame version: send this frame, and judge the last answer by the time its frame was taken. */
  private updateFromFrame(video: HTMLVideoElement, now: number, hidden: boolean, snap: boolean): GestureHit | null {
    if (now >= this.cooldownUntil && now - this.lastRun >= DETECT_EVERY_MS) {
      this.drawInput(video);
      if (sendToFrame('hand', this.input, now, { hands: this.wantHands })) this.lastRun = now;
    }
    const results = this.frameResults.splice(0);
    for (const r of results) {
      // An answer already on its way when a gesture fired belongs to the cooldown: ignore it.
      if (r.t < this.cooldownUntil || r.skipped) continue; // skipped: the helper was switching hand count
      const [hand, second] = this.pick(r.hands ?? (r.hand ? [r.hand] : []));
      this.onHand?.(hand ?? null, r.w, r.h, r.t, second);
      if (!snap) continue;
      const hit = this.judge(hand ? this.measure(hand, r.w, r.h) : null, r.t, hidden);
      if (hit) return hit;
    }
    return null;
  }

  /** Draws a small copy of the camera frame to detect hands on; returns its size. */
  private drawInput(video: HTMLVideoElement): [number, number] {
    const w = INPUT_WIDTH;
    const h = Math.max(1, Math.round((w * video.videoHeight) / video.videoWidth));
    if (this.input.width !== w || this.input.height !== h) { this.input.width = w; this.input.height = h; }
    this.input.getContext('2d')!.drawImage(video, 0, 0, w, h);
    return [w, h];
  }

  /** Runs one reading of the hand (or none) through the snap or peace rules. */
  private judge(sample: Sample | null, now: number, hidden: boolean): GestureHit | null {
    this.diagnose(sample, now);
    this.track(sample, now);
    if (hidden) {
      this.phase = 'idle';                                  // a half-finished snap means nothing now
      return this.stepPeace(sample, now) ? 'peace' : null;
    }
    this.peaceSince = 0;
    return this.step(sample, now) ? 'snap' : null;
  }

  /** Peace sign held steadily = come back. */
  private stepPeace(sample: Sample | null, now: number): boolean {
    if (sample?.peace) {
      this.lastPeaceAt = now;
      if (!this.peaceSince) {
        this.peaceSince = now;
        this.log('info', '[CamStudio] Peace tracking: peace sign seen, keep holding');
      }
      if (now - this.peaceSince >= PEACE_HOLD_MS) {
        this.peaceSince = 0;
        this.cooldownUntil = this.lastRun + COOLDOWN_MS;
        this.log('info', '[CamStudio] Peace sign recognised: coming back');
        return true;
      }
      return false;
    }
    if (this.peaceSince && !(sample === null && now - this.lastPeaceAt <= PEACE_GRACE_MS)) this.peaceSince = 0;
    return false;
  }

  // --- the state machine -----------------------------------------------------------------

  private step(sample: Sample | null, now: number): boolean {
    const pinched = !!sample && sample.mid < PINCH_ON && sample.mid < sample.idx * 0.9;
    const still = this.speed <= STILL_MAX;

    switch (this.phase) {
      case 'idle':
        if (!pinched) this.mustOpen = false;
        else if (!this.mustOpen && still) {
          this.phase = 'loaded';
          this.loadedAt = this.lastPinchAt = now;
          this.refPalm = sample.palm;
          this.log('info', '[CamStudio] Snap tracking: pinch started');
        }
        return false;

      case 'loaded': {
        if (pinched) {
          this.lastPinchAt = now;
          if (!still) this.loadedAt = now;                // moving: the pinch has to be held still again
          this.refPalm = Math.max(this.refPalm, sample.palm);
          if (now - this.loadedAt > MAX_HOLD_MS) { this.abort('pinch held too long'); this.mustOpen = true; }
          return false;
        }
        if (this.lastPinchAt - this.loadedAt < MIN_HOLD_MS) { this.abort('pinch too short'); return false; }

        const gap = now - this.lastPinchAt;
        if (!sample) {                                    // hand blurred out of tracking
          if (this.leftView(true)) { this.abort('hand moved out of the picture'); return false; }
          if (gap <= LOST_GRACE_MS) return this.fire('hand blurred out right after a steady pinch');
          this.abort('hand lost');
          return false;
        }
        if (gap > MAX_RELEASE_MS) { this.abort('release too slow (hand just relaxed)'); return false; }
        if (sample.mid < PINCH_OFF) return false;         // fingers are mid-way: wait for them to open

        if (!REQUIRE_CURL) return this.fire('fast release');
        this.phase = 'released';
        this.releasedAt = now;
        this.log('info', '[CamStudio] Snap tracking: fast release, waiting for the finger to whip in');
        return this.checkCurl(sample, now);
      }

      case 'released':
        if (!sample) {
          // Not the last frame's speed here: a real snap can jerk the hand as the fingers open.
          if (this.leftView(false)) { this.abort('hand moved out of the picture'); return false; }
          return this.fire('hand blurred out after release');
        }
        return this.checkCurl(sample, now);
    }
  }

  private checkCurl(sample: Sample, now: number): boolean {
    if (sample.palm <= this.refPalm * (1 - CURL_DROP)) return this.fire('middle finger whipped in');
    if (now - this.releasedAt > CONFIRM_MS) this.abort('finger never whipped in');
    return false;
  }

  /** Was the hand, when last seen, moving fast or at the picture's edge (so it left, rather than snapped)? */
  private leftView(lastFrameToo: boolean): boolean {
    return this.atEdge || this.speed > LEAVE_SPEED || (lastFrameToo && this.jump > LEAVE_JUMP);
  }

  /** Follows the palm's centre to tell a still hand from a moving one. */
  private track(s: Sample | null, now: number): void {
    if (!s) { this.recent = []; return; }  // keep speed, jump and atEdge from when the hand was last seen
    const r = this.recent;
    const prev = r[r.length - 1];
    r.push({ t: now, x: s.x, y: s.y });
    while (r.length > 2 && now - r[1].t >= SPEED_WINDOW_MS) r.shift();
    const first = r[0];
    const perSecond = (p: { t: number; x: number; y: number }) => Math.hypot(s.x - p.x, s.y - p.y) / s.size / ((now - p.t) / 1000);
    this.speed = now - first.t >= 60 ? perSecond(first) : Infinity; // a hand just seen isn't known to be still
    this.jump = prev && now > prev.t && now - prev.t <= 100 ? perSecond(prev) : 0;
    this.atEdge = s.edge;
  }

  private fire(reason: string): boolean {
    this.phase = 'idle';
    this.cooldownUntil = this.lastRun + COOLDOWN_MS;
    this.log('info', `[CamStudio] Snap detected: ${reason}`);
    return true;
  }

  private abort(reason: string): void {
    this.phase = 'idle';
    this.log('info', `[CamStudio] Snap tracking: gesture discarded (${reason})`);
  }

  // --- measuring ---------------------------------------------------------------------------

  /** Thumb-to-fingertip distances and middle-fingertip-to-palm distance, as fractions of hand size. */
  private measure(lm: Landmark[], w: number, h: number): Sample {
    const d = (a: number, b: number) => Math.hypot((lm[a].x - lm[b].x) * w, (lm[a].y - lm[b].y) * h);
    const size = Math.max(1e-3, d(0, 9)); // wrist to middle-finger knuckle
    const palmIdx = [0, 5, 9, 13, 17];
    const cx = palmIdx.reduce((s, i) => s + lm[i].x, 0) / palmIdx.length;
    const cy = palmIdx.reduce((s, i) => s + lm[i].y, 0) / palmIdx.length;
    const reach = (tip: number, joint: number) => d(0, tip) / Math.max(1e-3, d(0, joint)); // > 1 = finger stretched out
    const peace =
      reach(8, 6) > FINGER_UP && reach(12, 10) > FINGER_UP &&      // index and middle straight
      reach(16, 14) < FINGER_DOWN && reach(20, 18) < FINGER_DOWN && // ring and pinky folded
      d(8, 12) / size > V_SPREAD;                                    // and spread into a V
    return {
      mid: d(4, 12) / size,
      idx: d(4, 8) / size,
      palm: Math.hypot((lm[12].x - cx) * w, (lm[12].y - cy) * h) / size,
      peace,
      x: cx * w,
      y: cy * h,
      size,
      edge: lm.some((p) => p.x < EDGE || p.x > 1 - EDGE || p.y < EDGE || p.y > 1 - EDGE),
    };
  }

  private diagnose(sample: Sample | null, now: number): void {
    if (now - this.lastDiagnosticAt < DIAGNOSTIC_INTERVAL_MS) return;
    this.lastDiagnosticAt = now;
    if (!sample) {
      this.log('info', '[CamStudio] Snap tracking: no hand detected in camera frame');
      return;
    }
    this.log('info', '[CamStudio] Snap tracking: hand detected', {
      middleRatio: Number(sample.mid.toFixed(2)),
      indexRatio: Number(sample.idx.toFixed(2)),
      palmRatio: Number(sample.palm.toFixed(2)),
      handSpeed: Number.isFinite(this.speed) ? Number(this.speed.toFixed(1)) : null,
      peace: sample.peace,
      phase: this.phase,
    });
  }
}