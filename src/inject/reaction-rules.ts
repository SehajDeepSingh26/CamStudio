/**
 * The gesture side of reactions, kept free of browser APIs so it can be tested on its own.
 *
 *   measureHand()   turns MediaPipe's 21 hand points into a simple shape: which fingers are up,
 *                   which way the thumb points, how far apart the fingertips are.
 *   matches()       checks a shape against a rule from reactions.json (or a ready-made preset).
 *   ReactionTrigger decides when a reaction fires: the gesture must be held for a moment, the
 *                   most specific matching rule wins, and the same reaction will not fire again
 *                   until you have let go of the gesture.
 *   ComboWatch      listens for a combo's second gesture (e.g. fist after open palm), which only
 *                   has to be held briefly because it is a quick move.
 *   WaveTracker     spots a wave: an open hand swinging left, right, left.
 *   ClapTracker     spots a clap: both hands meeting and parting twice.
 *   palmsTogether() both hands up with the palms pressed together (🙏).
 *   pressedAsOne()  the same, when the tracker sees your pressed hands as one hand side-on.
 *
 * All distances are measured relative to the size of the hand, so it works near or far from the
 * camera, and in 3D (MediaPipe also estimates depth), so a finger pointing at the camera still
 * counts as stretched out rather than looking short and "folded". The numbers below are the first
 * thing to adjust if a gesture is hard to make.
 */
import type { Finger, GestureRule, ReactionStep } from '../shared/reactions';

// --- tuning ------------------------------------------------------------------------------
const FINGER_UP = 1.3;        // fingertip this much farther from the wrist than its middle joint = stretched out
const FINGER_DOWN = 1.05;     // no farther than this = folded
const CURLED = 0.6;           // or: fingertip this close to the middle of the palm (in hand sizes) = folded.
const TIP_IN = 1.0;           // or: fingertip closer to the wrist than this times its own knuckle = folded.
                              // In a fist the tips are hidden in the palm and the tracker has to guess the
                              // joints; these two only use the tip and the knuckles, which it sees well.
const THUMB_OUT = 0.55;       // thumb tip this far from the index knuckle (in hand sizes) = thumb out
const THUMB_IN = 0.42;        // closer than this = thumb tucked in
const THUMB_POINTS = 0.45;    // thumb tip this far above / below its knuckle = pointing up / down
const TOUCH = 0.3;            // finger ends closer than this (in hand sizes) = touching
const TOUCH_OUT = 1.0;        // ...and they must meet at least this far from the wrist (in index-knuckle
                              // distances), so a thumb tucked over the fingers of a fist doesn't count
const SNAP_GAP = 0.55;        // thumb tip this close to the middle fingertip = a snap may be starting
const GRACE_MS = 150;         // the gesture may drop out for a frame or two without restarting the hold
const LET_GO_MS = 300;        // a reaction plays again only after its gesture was gone this long
const WAVE_SWING = 0.3;       // a wave's swing: the fingertips move at least this far (in hand sizes)...
const WAVE_SWINGS = 3;        // ...this many times, changing direction (left, right, left)...
const WAVE_WINDOW_MS = 2000;  // ...within this long
const WAVE_LOST_MS = 400;     // the hand may blur out of tracking (or its shape be misread) this long mid-wave
const WAVE_QUIET_MS = 1500;   // after a wave, the next one counts only after this long
const COOLDOWN_MS = 1000;     // quiet time after a reaction finishes
// Two hands (only tracked while a "pray" or "clap" reaction is on). Distances in hand sizes.
const PRAY_GAP = 1.0;         // palms pressed together: their centres are closer than this...
const PRAY_TIPS = 0.9;        // ...and so are the middle fingertips
const FACING = 0.35;          // the knuckle row this wide on screen (in hand sizes; about 0.7 facing the camera,
                              // near 0 side-on) = the palm (or back) is turned to the camera...
const SIDE_ON = 0.3;          // ...narrower than this = the hand is seen side-on, like palms pressed together
const UPRIGHT = 0.5;          // wrist to knuckles rising at least this much (in hand sizes) = the hand points up
const TWO_HAND_GRACE_MS = 350; // a two-hand gesture may drop out this long: touching hands often blur for a moment
const CLAP_MEET = 1.0;        // palms closer than this = the hands meet (an off-centre clap, palm to the middle
                              // of the other hand, counts too)
const CLAP_APART = 1.25;      // farther than this = apart again, ready for the next clap
const CLAP_CLOSE = 3.0;       // the hands blur out of tracking while closing in from this close = they met
const CLAP_MERGE_MS = 300;    // ...within this long
const CLAP_MIN_MS = 150;      // two meets closer together than this are the same clap seen twice
const CLAPS = 2;              // meet this many times...
const CLAP_WINDOW_MS = 1500;  // ...within this long
const CLAP_QUIET_MS = 1500;   // after a clap, the next one counts only after this long
// -------------------------------------------------------------------------------------------

export interface Point { x: number; y: number; z?: number }

export type FingerState = 'up' | 'down' | 'unclear';

export interface HandShape {
  fingers: Record<Finger, FingerState>;
  why: Record<Finger, string>;              // the numbers behind each finger, for the console
  thumbPoints: 'up' | 'down' | 'side';
  tipGap: (a: Finger, b: Finger) => number; // distance between two fingertips, in hand sizes
  touch: (a: Finger, b: Finger) => { gap: number; out: number }; // see touchOf() below
  center: Point;                            // middle of the palm, 0..1 in the camera picture
  span: { x: number; y: number };           // the hand's size as a fraction of the picture's width / height
  tips: Record<Finger, Point>;              // fingertips, 0..1 in the camera picture
  wrist: Point;
  facing: number;                           // how wide the knuckle row looks, in hand sizes: ~0.7 = palm or back
                                            // to the camera, near 0 = side-on
  rise: number;                             // how far the knuckles are above the wrist, in hand sizes (1 = straight up)
  other: HandShape | null;                  // your other hand, when both are tracked (set by the caller)
}

const TIP: Record<Finger, number> = { thumb: 4, index: 8, middle: 12, ring: 16, pinky: 20 };
const MIDDLE_JOINT: Record<Exclude<Finger, 'thumb'>, number> = { index: 6, middle: 10, ring: 14, pinky: 18 };
const KNUCKLE: Record<Exclude<Finger, 'thumb'>, number> = { index: 5, middle: 9, ring: 13, pinky: 17 };
// The last two bones of each finger, as pairs of points: where crossed or touching fingers meet.
const END_BONES: Record<Finger, [number, number][]> = {
  thumb: [[2, 3], [3, 4]], index: [[6, 7], [7, 8]], middle: [[10, 11], [11, 12]], ring: [[14, 15], [15, 16]], pinky: [[18, 19], [19, 20]],
};

/** Reads the shape of one hand. `w` and `h` are the picture size the points were measured on. */
export function measureHand(lm: Point[], w: number, h: number): HandShape {
  // Points in pixels; z (depth) uses about the same scale as x, so it is multiplied by the width too.
  const P = (i: number): [number, number, number] => [lm[i].x * w, lm[i].y * h, (lm[i].z ?? 0) * w];
  const dist = (p: number[], q: number[]) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
  const d = (a: number, b: number) => dist(P(a), P(b));
  const size = Math.max(1e-3, d(0, 9)); // wrist to middle-finger knuckle

  const palm = [0, 5, 9, 13, 17];
  const avg = (k: 'x' | 'y' | 'z') => palm.reduce((s, i) => s + (lm[i][k] ?? 0), 0) / palm.length;
  const pc = { x: avg('x'), y: avg('y'), z: avg('z') }; // middle of the palm
  const toPalm = (i: number) => Math.hypot((lm[i].x - pc.x) * w, (lm[i].y - pc.y) * h, ((lm[i].z ?? 0) - pc.z) * w) / size;

  const why = {} as Record<Finger, string>;
  const finger = (f: Exclude<Finger, 'thumb'>): FingerState => {
    const reach = d(0, TIP[f]) / Math.max(1e-3, d(0, MIDDLE_JOINT[f]));
    const palmGap = toPalm(TIP[f]);
    const tipIn = d(0, TIP[f]) / Math.max(1e-3, d(0, KNUCKLE[f]));
    why[f] = `joints ${reach.toFixed(2)} palm ${palmGap.toFixed(2)} knuckle ${tipIn.toFixed(2)}`;
    if (reach > FINGER_UP) return 'up';
    return reach < FINGER_DOWN || palmGap < CURLED || tipIn < TIP_IN ? 'down' : 'unclear';
  };
  const thumbOut = d(4, 5) / size;
  why.thumb = `out ${thumbOut.toFixed(2)}`;
  const thumbRise = ((lm[2].y - lm[4].y) * h) / size; // > 0 = tip above its knuckle (y grows downward)

  const fingers: Record<Finger, FingerState> = {
    thumb: thumbOut > THUMB_OUT ? 'up' : thumbOut < THUMB_IN ? 'down' : 'unclear',
    index: finger('index'),
    middle: finger('middle'),
    ring: finger('ring'),
    pinky: finger('pinky'),
  };

  /** Closest point on bone a-b to point p, and the distance. */
  const toBone = (p: number[], a: number, b: number) => {
    const A = P(a), B = P(b);
    const ab = [B[0] - A[0], B[1] - A[1], B[2] - A[2]];
    const len2 = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2 || 1e-6;
    const k = Math.max(0, Math.min(1, ((p[0] - A[0]) * ab[0] + (p[1] - A[1]) * ab[1] + (p[2] - A[2]) * ab[2]) / len2));
    const q = [A[0] + ab[0] * k, A[1] + ab[1] * k, A[2] + ab[2] * k];
    return { q, gap: dist(p, q) };
  };
  return {
    fingers,
    why,
    thumbPoints: thumbRise > THUMB_POINTS ? 'up' : thumbRise < -THUMB_POINTS ? 'down' : 'side',
    tipGap: (a, b) => d(TIP[a], TIP[b]) / size,
    // How two fingers touch: `gap` is the closest distance from either fingertip to the other
    // finger's last two bones (so crossed or overlapping fingers count wherever they meet), in hand sizes; `out` is how far from the wrist they meet, compared with the index
    // knuckle (below 1 = inside the hand, like a thumb tucked over the fingers of a fist).
    touch: (a, b) => {
      let best = { gap: Infinity, at: [0, 0, 0] as number[] };
      for (const [from, other] of [[a, b], [b, a]] as [Finger, Finger][]) {
        const tip = P(TIP[from]);
        for (const [j, k] of END_BONES[other]) {
          const { q, gap } = toBone(tip, j, k);
          if (gap < best.gap) best = { gap, at: [(tip[0] + q[0]) / 2, (tip[1] + q[1]) / 2, (tip[2] + q[2]) / 2] };
        }
      }
      return { gap: best.gap / size, out: dist(best.at, P(0)) / Math.max(1e-3, d(0, 5)) };
    },
    center: { x: pc.x, y: pc.y },
    span: { x: size / w, y: size / h },
    tips: Object.fromEntries((Object.keys(TIP) as Finger[]).map((f) => [f, { x: lm[TIP[f]].x, y: lm[TIP[f]].y }])) as Record<Finger, Point>,
    wrist: { x: lm[0].x, y: lm[0].y },
    facing: Math.hypot((lm[5].x - lm[17].x) * w, (lm[5].y - lm[17].y) * h) / size,
    rise: ((lm[0].y - lm[9].y) * h) / size,
    other: null,
  };
}

/** Distance between two points of two hands (0..1 in the picture), in hand sizes. */
function apart(a: HandShape, b: HandShape, p: Point, q: Point): number {
  const sx = (a.span.x + b.span.x) / 2, sy = (a.span.y + b.span.y) / 2;
  return Math.hypot((p.x - q.x) / sx, (p.y - q.y) / sy);
}

/** How far apart your two palms are, in hand sizes (Infinity with one hand). */
export function palmGap(shape: HandShape): number {
  return shape.other ? apart(shape, shape.other, shape.center, shape.other.center) : Infinity;
}

/**
 * Both hands up with the palms pressed together (🙏): neither hand is a fist (pressed fingers seen
 * edge-on are often "unclear", so only folded ones count against it), both point up, and the palms
 * and fingertips are close together.
 */
export function palmsTogether(shape: HandShape): boolean {
  const o = shape.other;
  if (!o) return false;
  const upright = (s: HandShape) => s.tips.middle.y < s.wrist.y;
  return notFist(shape) && notFist(o) && upright(shape) && upright(o)
    && palmGap(shape) < PRAY_GAP && apart(shape, o, shape.tips.middle, o.tips.middle) < PRAY_TIPS;
}

/**
 * Palms pressed together that the tracker sees as a single hand: hands brought into view already
 * pressed together often are (it finds one hand where the two overlap). That hand is seen side-on,
 * points up and isn't a fist. A lone hand held up side-on looks the same, so it counts too.
 */
export function pressedAsOne(shape: HandShape): boolean {
  return !shape.other && shape.facing < SIDE_ON && shape.rise > UPRIGHT && notFist(shape);
}

/** At least three of the four fingers aren't folded (pressed fingers seen edge-on are often "unclear"). */
function notFist(s: HandShape): boolean {
  return (['index', 'middle', 'ring', 'pinky'] as Finger[]).filter((f) => s.fingers[f] !== 'down').length >= 3;
}

/**
 * True when the thumb is out and its tip is at the middle fingertip: how a finger snap starts.
 * Seen from the side, a cocked snap looks just like a thumbs up, so with the snap on, reactions
 * wait. Not a snap: a thumb tucked over the folded fingers (a fist, or pointing with the thumb
 * holding the middle finger down), or a thumb nearer the index finger than the middle one (a
 * OK sign). The snap detector uses the same "nearer the middle" test.
 */
export function snapStarting(shape: HandShape): boolean {
  const middle = shape.tipGap('thumb', 'middle');
  return shape.fingers.thumb !== 'down' && middle < SNAP_GAP && middle < shape.tipGap('thumb', 'index') * 0.9;
}

/** The hand in words, for the console: "thumb up, index down, ... (thumb points up)". */
export function describeShape(shape: HandShape): string {
  const f = shape.fingers;
  const t = shape.touch('thumb', 'index');
  const touching = t.gap < TOUCH && t.out > TOUCH_OUT ? 'thumb + index touching'
    : t.gap < TOUCH ? 'thumb + index touch inside the hand (not counted)' : 'thumb + index apart';
  // With the numbers behind each finger, so a misread finger can be tuned from a pasted log line.
  const one = (k: Finger) => `${k} ${f[k]} [${shape.why[k]}]`;
  const turned = shape.facing >= FACING ? 'palm or back to camera' : shape.facing < SIDE_ON ? 'hand side-on' : 'hand half turned';
  const hands = shape.other ? `; 2 hands, palms ${palmsTogether(shape) ? 'together' : 'apart'} [gap ${palmGap(shape).toFixed(2)}]`
    : pressedAsOne(shape) ? '; looks like pressed palms' : '';
  return `${(['thumb', 'index', 'middle', 'ring', 'pinky'] as Finger[]).map(one).join(', ')} `
    + `(thumb points ${shape.thumbPoints}; ${touching} [gap ${t.gap.toFixed(2)}, out ${t.out.toFixed(2)}]; `
    + `${turned} [${shape.facing.toFixed(2)}, up ${shape.rise.toFixed(2)}]${hands})`;
}

/** Does this hand shape satisfy the rule? */
export function matches(rule: GestureRule, shape: HandShape): boolean {
  if (rule.motion) return false; // a moving gesture is never a still shape (see WaveTracker, ClapTracker)
  if (rule.together && !palmsTogether(shape) && !pressedAsOne(shape)) return false;
  // e.g. OK: each hand of a 🙏 can look like one, and so can the single side-on hand the tracker
  // sometimes sees for both. A real OK is shown to the camera.
  if (rule.oneHand && (shape.other || shape.facing < FACING)) return false;
  for (const [f, want] of Object.entries(rule.fingers) as [Finger, string][]) {
    if (want !== 'any' && shape.fingers[f] !== want) return false;
  }
  if (rule.thumbPoints && shape.thumbPoints !== rule.thumbPoints) return false;
  if (rule.touching) {
    const t = shape.touch(rule.touching[0], rule.touching[1]);
    if (t.gap >= TOUCH || t.out <= TOUCH_OUT) return false;
  }
  return true;
}

/**
 * How much a rule asks for. When two rules match, the stricter one wins (thumbs up beats fist).
 * Touching fingertips are the clearest sign of all, so a rule that asks for them always beats one
 * that doesn't: an OK sign can also match a looser rule, and then the OK sign should win.
 */
export function specificity(rule: GestureRule): number {
  return Object.values(rule.fingers).filter((w) => w !== 'any').length
    + (rule.thumbPoints ? 1 : 0)
    + (rule.touching ? 10 : 0)
    + (rule.together ? 20 : 0); // both hands pressed together beats an open palm, which each hand also is
}

/**
 * Decides when a reaction fires. Feed it one hand reading at a time.
 *
 * Once a gesture's hold has started it is "sticky": a misread frame or two (the gesture not seen,
 * the hand jerking, or a similar gesture read instead, like a fist for a thumbs down) doesn't restart
 * it, and a different gesture only takes over once it has been seen for longer than that.
 *
 * A combo's second gesture belongs to the combo: while the combo waits for it (reserve), and after it
 * fired until you let go of it (holdOff), it starts no other reaction. Otherwise the fist that makes
 * the boom would go on to start a fist reaction of its own (the aura) as soon as the boom ends.
 */
export class ReactionTrigger {
  private holding: { id: string; since: number; lastSeen: number; grace: number } | null = null;
  private mustRelease = new Map<string, number>(); // fired, still held: id -> last seen. Waits for a let-go
  private cooldownUntil = 0;
  private reserved: GestureRule | null = null;     // a combo is waiting for this gesture
  private heldOver: { rule: GestureRule; lastSeen: number } | null = null; // a combo's gesture, still held after it fired

  /** A combo is waiting for this gesture (null = none): it starts no other reaction meanwhile. */
  reserve(rule: GestureRule | null): void {
    this.reserved = rule;
  }

  /** A combo's second gesture just fired at `t`: it starts nothing else until it is let go. */
  holdOff(rule: GestureRule, t: number): void {
    this.heldOver = { rule, lastSeen: t };
  }

  constructor(private log: (msg: string) => void = (m) => console.info(m)) {}

  /**
   * `shape` is null when no hand is in view. `t` is when the frame was taken (ms).
   * Returns the reaction to play now, or null.
   */
  feed<T extends ReactionStep>(shape: HandShape | null, t: number, reactions: T[], steady = true): T | null {
    const ho = this.heldOver;
    if (ho && shape && matches(ho.rule, shape)) ho.lastSeen = t;
    else if (ho && t - ho.lastSeen > LET_GO_MS) this.heldOver = null; // a real let-go, not a flicker
    const claimed = !!shape && [this.reserved, this.heldOver?.rule].some((r) => !!r && matches(r, shape));

    let best: T | null = null;
    if (shape && !claimed) {
      for (const r of reactions) {
        if (matches(r.rule, shape) && (!best || specificity(r.rule) > specificity(best.rule))) best = r;
      }
    }
    for (const [id, last] of this.mustRelease) {
      if (best?.id === id) this.mustRelease.set(id, t);
      else if (t - last > LET_GO_MS) this.mustRelease.delete(id); // a real let-go, not a flicker
    }

    const h = this.holding;
    const recent = !!h && t - h.lastSeen <= h.grace;
    if (h && !recent) this.holding = null;
    // A gesture counts only while the hand is held fairly still: a moving hand is on its way
    // somewhere (or waving), and an open palm passing by shouldn't start the fireball.
    if (!best || this.mustRelease.has(best.id) || !steady) return null;
    if (h && recent && h.id !== best.id) return null; // the held gesture misread for a moment: don't switch yet
    if (!h || !recent) {
      this.holding = { id: best.id, since: t, lastSeen: t, grace: best.rule.together ? TWO_HAND_GRACE_MS : GRACE_MS };
      this.log(`[CamStudio] Reaction "${best.name}": ${best.gestureLabel} seen, keep holding`);
      return null;
    }
    h.lastSeen = t;
    if (t - h.since < best.holdMs || t < this.cooldownUntil) return null;

    this.holding = null;
    this.mustRelease.set(best.id, t);
    this.log(`[CamStudio] Reaction "${best.name}" triggered`);
    return best;
  }

  /** Call when a reaction finishes playing (at time `t`), to start the quiet period. */
  finished(t: number): void {
    this.cooldownUntil = t + COOLDOWN_MS;
    // Still holding the gesture when it ends (e.g. a "hold" reaction reached its limit)? Count the
    // let-go from now, so it doesn't play again until you really let go.
    for (const [id, last] of this.mustRelease) this.mustRelease.set(id, Math.max(last, t));
  }

  /** True once the quiet time after the last reaction is over. */
  canStart(t: number): boolean {
    return t >= this.cooldownUntil;
  }

  /** Forget a half-held gesture (e.g. while frozen or hidden). */
  reset(): void {
    this.holding = null;
  }

  /** Forget everything about the hand so far, including gestures waiting for a let-go. */
  forget(): void {
    this.holding = null;
    this.mustRelease.clear();
  }
}

/**
 * Listens for a combo's second gesture. It is armed when the first animation starts, stays armed
 * while it plays, and for `withinMs` after it ends. The gesture only has to be held for its own
 * (short) hold time, because closing your hand into a fist is a quick move.
 */
export class ComboWatch<T extends ReactionStep & { withinMs: number }> {
  private next: T | null = null;
  private until = Infinity;
  private since = -1;      // when the gesture was first seen (-1 = not seen)
  private lastSeen = 0;

  constructor(private log: (msg: string) => void = (m) => console.info(m)) {}

  get armed(): boolean {
    return this.next !== null;
  }

  /** The gesture it is waiting for, or null. */
  get gesture(): GestureRule | null {
    return this.next?.rule ?? null;
  }

  /** The first animation started: listen for `next` until told otherwise. */
  arm(next: T): void {
    this.next = next;
    this.until = Infinity;
    this.since = -1;
  }

  /** The first animation ended at `t`: keep listening for the follow-up's `withinMs` more. */
  firstEnded(t: number): void {
    if (this.next) this.until = t + this.next.withinMs;
  }

  disarm(): void {
    this.next = null;
  }

  /** Feed one hand reading. Returns the follow-up to play now, or null. */
  feed(shape: HandShape | null, t: number): T | null {
    const next = this.next;
    if (!next) return null;
    if (t > this.until) {
      this.log(`[CamStudio] Reaction "${next.name}": no ${next.gestureLabel} in time, combo over`);
      this.disarm();
      return null;
    }
    if (shape && matches(next.rule, shape)) {
      if (this.since < 0) this.since = t;
      this.lastSeen = t;
      if (t - this.since < next.holdMs) return null;
      this.disarm();
      this.log(`[CamStudio] Reaction "${next.name}" triggered`);
      return next;
    }
    if (this.since >= 0 && t - this.lastSeen > GRACE_MS) this.since = -1;
    return null;
  }
}

/**
 * Spots a wave: an open hand whose fingertips swing sideways at least WAVE_SWINGS times, changing
 * direction each time, within WAVE_WINDOW_MS. Distances are in hand sizes, so it works near or far
 * from the camera. Feed it every hand reading.
 *
 * It follows the middle fingertip rather than the palm, so a wave from the wrist (palm nearly still,
 * fingers swinging) counts as well as one from the elbow. A waving hand blurs, so "open" is lenient:
 * no more than one finger folded, with the middle or ring finger clearly up. Those two are the ones
 * folded in a rock sign, so shaking a 🤘 whose folded fingers blur to "unclear" is not a wave.
 */
export class WaveTracker {
  private path: { t: number; x: number }[] = [];
  private quietUntil = 0;

  /** Returns true on the reading that completes a wave. */
  feed(shape: HandShape | null, t: number): boolean {
    if (t < this.quietUntil) return false;
    const four = shape ? (['index', 'middle', 'ring', 'pinky'] as Finger[]).map((f) => shape.fingers[f]) : [];
    const open = (four[1] === 'up' || four[2] === 'up') && four.filter((s) => s === 'down').length <= 1;
    if (!open) {
      const last = this.path[this.path.length - 1];
      if (last && t - last.t > WAVE_LOST_MS) this.path = [];
      return false;
    }
    this.path.push({ t, x: shape!.tips.middle.x / shape!.span.x });
    while (this.path.length && t - this.path[0].t > WAVE_WINDOW_MS) this.path.shift();

    // Count swings: from each turning point the palm must travel WAVE_SWING before it counts.
    // The first swing is measured from the farthest point reached so far, not from where the hand
    // started (usually mid-swing), so a small wave counts its first swing in full like the others.
    let swings = 0;
    let dir = 0;
    let peak = this.path[0].x;
    let lo = peak, hi = peak;
    for (const { x } of this.path) {
      if (dir === 0) {
        lo = Math.min(lo, x); hi = Math.max(hi, x);
        if (hi - lo >= WAVE_SWING) { dir = x === hi ? 1 : -1; peak = x; swings = 1; }
      } else if ((x - peak) * dir > 0) {
        peak = x;                                         // still going the same way
      } else if (Math.abs(peak - x) >= WAVE_SWING) {
        dir = -dir; peak = x; swings++;                   // turned around and swung back far enough
      }
    }
    if (swings < WAVE_SWINGS) return false;
    this.path = [];
    this.quietUntil = t + WAVE_QUIET_MS;
    return true;
  }

  reset(): void {
    this.path = [];
  }
}

/**
 * Spots a clap: your two palms meet and part CLAPS times within CLAP_WINDOW_MS. A meet is the palms
 * coming closer than CLAP_MEET, or, as the tracker often loses touching hands (it sees one blurred
 * hand, or none), the hands dropping out of tracking right after closing in. Needs both hands
 * tracked. Feed it every reading, also when no hand is seen.
 */
export class ClapTracker {
  private meets: number[] = [];
  private ready = false; // the hands were seen apart since the last meet
  private lastPair: { t: number; gap: number; closing: boolean } | null = null;
  private quietUntil = 0;

  /** Returns true on the reading that completes a clap. */
  feed(shape: HandShape | null, t: number): boolean {
    if (t < this.quietUntil) return false;
    let met = false;
    if (shape?.other) {
      const gap = palmGap(shape);
      const prev = this.lastPair;
      this.lastPair = { t, gap, closing: !!prev && t - prev.t < CLAP_MERGE_MS && gap < prev.gap };
      if (gap > CLAP_APART) this.ready = true;
      else if (gap < CLAP_MEET && this.ready) met = true;
    } else if (this.ready && this.lastPair && t - this.lastPair.t < CLAP_MERGE_MS
      && this.lastPair.gap < CLAP_CLOSE && (this.lastPair.closing || this.lastPair.gap < CLAP_APART)) {
      met = true; // the hands blurred out of tracking as they met
    }
    if (!met) return false;
    this.ready = false;
    const last = this.meets[this.meets.length - 1];
    if (last !== undefined && t - last < CLAP_MIN_MS) return false;
    this.meets = this.meets.filter((m) => t - m <= CLAP_WINDOW_MS);
    this.meets.push(t);
    if (this.meets.length < CLAPS) return false;
    this.meets = [];
    this.quietUntil = t + CLAP_QUIET_MS;
    return true;
  }

  reset(): void {
    this.meets = [];
    this.ready = false;
    this.lastPair = null;
  }
}
