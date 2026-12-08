/**
 * Types for reactions: "make this gesture, and this animation plays on your camera".
 *
 * You describe your reactions in reactions/reactions.json (see reactions/README.md). At build time
 * scripts/reactions.mjs checks that file and writes a cleaned-up copy to dist/reactions/reactions.json,
 * in the ReactionDef shape below, next to the animation files. The page and the popup read that copy.
 */

export type Finger = 'thumb' | 'index' | 'middle' | 'ring' | 'pinky';
export const FINGERS: readonly Finger[] = ['thumb', 'index', 'middle', 'ring', 'pinky'];

/** How one finger must be: stretched out, folded, or either. */
export type FingerWant = 'up' | 'down' | 'any';

/** A gesture, described by its shape rather than by code. */
export interface GestureRule {
  fingers: Record<Finger, FingerWant>;
  thumbPoints?: 'up' | 'down';  // which way the thumb points (thumbs up / down)
  touching?: [Finger, Finger];  // these two fingertips touch (e.g. thumb + index for "OK")
}

export type Placement = 'full' | 'center' | 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | 'near-hand';
export type Layer = 'front' | 'behind';

/** One reaction, as written by the build into dist/reactions/reactions.json. */
export interface ReactionDef {
  id: string;            // from the name, e.g. "Party time" -> "party-time"
  name: string;
  gestureLabel: string;  // e.g. "Thumbs up", or "Your finger rule"
  rule: GestureRule;
  holdMs: number;        // how long the gesture must be held
  clip: string;          // path inside the extension, e.g. "reactions/party-time.gif"
  mime: string;          // image/gif, image/webp or image/png
  seconds: number | null; // how long it shows; null = play the animation once
  placement: Placement;
  layer: Layer;
  size: number;          // width as a fraction of the picture (not used for "full")
}

export interface ReactionsFile {
  reactions: ReactionDef[];
}
