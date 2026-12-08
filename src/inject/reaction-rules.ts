/**
 * The gesture side of reactions, kept free of browser APIs so it can be tested on its own.
 *
 *   measureHand()   turns MediaPipe's 21 hand points into a simple shape: which fingers are up,
 *                   which way the thumb points, how far apart the fingertips are.
 *   matches()       checks a shape against a rule from reactions.json (or a ready-made preset).
 *   ReactionTrigger decides when a reaction fires: the gesture must be held for a moment, the
 *                   most specific matching rule wins, and the same reaction will not fire again
 *                   until you have let go of the gesture.
 *
 * All distances are measured relative to the size of the hand, so it works near or far from the
 * camera. The numbers below are the first thing to adjust if a gesture is hard to make.
 */
import type { Finger, GestureRule, ReactionDef } from '../shared/reactions';

// --- tuning ------------------------------------------------------------------------------
const FINGER_UP = 1.3;        // fingertip this much farther from the wrist than its middle joint = stretched out
const FINGER_DOWN = 1.05;     // no farther than this = folded
const THUMB_OUT = 0.55;       // thumb tip this far from the index knuckle (in hand sizes) = thumb out
const THUMB_IN = 0.42;        // closer than this = thumb tucked in
const THUMB_POINTS = 0.45;    // thumb tip this far above / below its knuckle = pointing up / down
const TOUCH = 0.3;            // fingertips closer than this (in hand sizes) = touching
const GRACE_MS = 150;         // the gesture may drop out for a frame or two without restarting the hold
const COOLDOWN_MS = 1000;     // quiet time after a reaction finishes
// -------------------------------------------------------------------------------------------

export interface Point { x: number; y: number }

export type FingerState = 'up' | 'down' | 'unclear';

export interface HandShape {
  fingers: Record<Finger, FingerState>;
  thumbPoints: 'up' | 'down' | 'side';
  tipGap: (a: Finger, b: Finger) => number; // distance between two fingertips, in hand sizes
  center: Point;                            // middle of the palm, 0..1 in the camera picture
}

const TIP: Record<Finger, number> = { thumb: 4, index: 8, middle: 12, ring: 16, pinky: 20 };
const MIDDLE_JOINT: Record<Exclude<Finger, 'thumb'>, number> = { index: 6, middle: 10, ring: 14, pinky: 18 };

/** Reads the shape of one hand. `w` and `h` are the picture size the points were measured on. */
export function measureHand(lm: Point[], w: number, h: number): HandShape {
  const d = (a: number, b: number) => Math.hypot((lm[a].x - lm[b].x) * w, (lm[a].y - lm[b].y) * h);
  const size = Math.max(1e-3, d(0, 9)); // wrist to middle-finger knuckle

  const finger = (f: Exclude<Finger, 'thumb'>): FingerState => {
    const reach = d(0, TIP[f]) / Math.max(1e-3, d(0, MIDDLE_JOINT[f]));
    return reach > FINGER_UP ? 'up' : reach < FINGER_DOWN ? 'down' : 'unclear';
  };
  const thumbOut = d(4, 5) / size;
  const thumbRise = ((lm[2].y - lm[4].y) * h) / size; // > 0 = tip above its knuckle (y grows downward)

  const palm = [0, 5, 9, 13, 17];
  return {
    fingers: {
      thumb: thumbOut > THUMB_OUT ? 'up' : thumbOut < THUMB_IN ? 'down' : 'unclear',
      index: finger('index'),
      middle: finger('middle'),
      ring: finger('ring'),
      pinky: finger('pinky'),
    },
    thumbPoints: thumbRise > THUMB_POINTS ? 'up' : thumbRise < -THUMB_POINTS ? 'down' : 'side',
    tipGap: (a, b) => d(TIP[a], TIP[b]) / size,
    center: {
      x: palm.reduce((s, i) => s + lm[i].x, 0) / palm.length,
      y: palm.reduce((s, i) => s + lm[i].y, 0) / palm.length,
    },
  };
}

/** Does this hand shape satisfy the rule? */
export function matches(rule: GestureRule, shape: HandShape): boolean {
  for (const [f, want] of Object.entries(rule.fingers) as [Finger, string][]) {
    if (want !== 'any' && shape.fingers[f] !== want) return false;
  }
  if (rule.thumbPoints && shape.thumbPoints !== rule.thumbPoints) return false;
  if (rule.touching && shape.tipGap(rule.touching[0], rule.touching[1]) >= TOUCH) return false;
  return true;
}

/** How much a rule asks for. When two rules match, the stricter one wins (thumbs up beats fist). */
export function specificity(rule: GestureRule): number {
  return Object.values(rule.fingers).filter((w) => w !== 'any').length
    + (rule.thumbPoints ? 1 : 0)
    + (rule.touching ? 2 : 0);
}

/** Decides when a reaction fires. Feed it one hand reading at a time. */
export class ReactionTrigger {
  private holding: { id: string; since: number; lastSeen: number } | null = null;
  private mustRelease = new Set<string>(); // fired and still being held: wait for a let-go
  private cooldownUntil = 0;

  constructor(private log: (msg: string) => void = (m) => console.info(m)) {}

  /**
   * `shape` is null when no hand is in view. `t` is when the frame was taken (ms).
   * Returns the reaction to play now, or null.
   */
  feed(shape: HandShape | null, t: number, reactions: ReactionDef[]): ReactionDef | null {
    let best: ReactionDef | null = null;
    if (shape) {
      for (const r of reactions) {
        if (matches(r.rule, shape) && (!best || specificity(r.rule) > specificity(best.rule))) best = r;
      }
    }
    for (const id of this.mustRelease) if (best?.id !== id) this.mustRelease.delete(id);

    if (!best || this.mustRelease.has(best.id)) {
      if (this.holding && t - this.holding.lastSeen > GRACE_MS) this.holding = null;
      return null;
    }
    if (!this.holding || this.holding.id !== best.id) {
      this.holding = { id: best.id, since: t, lastSeen: t };
      this.log(`[CamStudio] Reaction "${best.name}": ${best.gestureLabel} seen, keep holding`);
      return null;
    }
    this.holding.lastSeen = t;
    if (t - this.holding.since < best.holdMs || t < this.cooldownUntil) return null;

    this.holding = null;
    this.mustRelease.add(best.id);
    this.log(`[CamStudio] Reaction "${best.name}" triggered`);
    return best;
  }

  /** Call when a reaction finishes playing (at time `t`), to start the quiet period. */
  finished(t: number): void {
    this.cooldownUntil = t + COOLDOWN_MS;
  }

  /** Forget a half-held gesture (e.g. while frozen or hidden). */
  reset(): void {
    this.holding = null;
  }
}
