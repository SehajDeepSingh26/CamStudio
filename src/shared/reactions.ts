/**
 * Types for reactions: "make this gesture, and this animation plays on your camera". Instead of an
 * animation a reaction can show a text sticker ("BRB").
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
  together?: boolean;           // both hands, palms pressed together (the "pray" preset 🙏)
  motion?: 'wave' | 'clap';     // a moving gesture instead of a held shape ("wave", or "clap" with both hands)
  oneHand?: boolean;            // only counts with a single hand in view (the "ok" preset: pressed palms look like it)
}

export type Placement = 'full' | 'center' | 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | 'near-hand' | 'fingertip';
export type Layer = 'front' | 'behind';

/**
 * How long an animation shows: seconds, null = play the animation once, or "hold" = for as long as
 * you keep making the gesture (up to 10 seconds).
 */
export type Duration = number | null | 'hold';

/** One gesture and the animation it plays. */
export interface ReactionStep {
  id: string;            // from the name, e.g. "Party time" -> "party-time"
  name: string;
  gestureLabel: string;  // e.g. "Thumbs up", or a description of your finger rule
  rule: GestureRule;
  holdMs: number;        // how long the gesture must be held
  clip: string;          // path inside the extension, e.g. "reactions/party-time.gif" ("" for text)
  mime: string;          // image/gif, image/webp or image/png ("" for text)
  text?: string;         // a text sticker instead of an animation, e.g. "BRB"
  color?: string;        // sticker colour, "#rrggbb"
  seconds: Duration;
  placement: Placement;
  layer: Layer;
  size: number;          // width as a fraction of the picture (not used for "full")
}

/** One reaction, as written by the build into dist/reactions/reactions.json. */
export interface ReactionDef extends ReactionStep {
  then: FollowUp | null; // a combo's second step, e.g. open palm (fireball) then fist (boom)
  also?: Extra[];        // more animations shown at the same time, e.g. a dancing dog in each corner
}

/** An extra animation (or text) that plays alongside a reaction's own, for as long as it does. */
export interface Extra {
  id: string;            // e.g. "rock-on--also", then "rock-on--also-2"
  name: string;
  clip: string;          // "" for text
  mime: string;
  text?: string;
  color?: string;
  placement: Placement;
  layer: Layer;
  size: number;
}

/**
 * The second step of a combo. Its gesture counts while the first animation plays, or up to
 * `withinMs` after it ends, and its animation replaces the first one.
 */
export interface FollowUp extends ReactionStep {
  withinMs: number;
}

export interface ReactionsFile {
  reactions: ReactionDef[];
}
