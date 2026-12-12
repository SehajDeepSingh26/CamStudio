/**
 * Types for reactions: "make this gesture, and this animation plays on your camera". Instead of an
 * animation a reaction can show a text sticker ("BRB"), or draw a glowing line that follows your
 * fingertip (a laser pointer or an air pen).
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
  motion?: 'wave';              // a moving gesture instead of a held shape (the "wave" preset)
}

export type Placement = 'full' | 'center' | 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | 'near-hand' | 'fingertip';
export type Layer = 'front' | 'behind';

/**
 * How long an animation shows: seconds, null = play the animation once, or "hold" = for as long as
 * you keep making the gesture (up to 10 seconds).
 */
export type Duration = number | null | 'hold';

/** Air drawing: "laser" = a short fading trail and a bright dot, "pen" = lines that stay a few seconds. */
export type DrawStyle = 'laser' | 'pen';

/** One gesture and the animation it plays. */
export interface ReactionStep {
  id: string;            // from the name, e.g. "Party time" -> "party-time"
  name: string;
  gestureLabel: string;  // e.g. "Thumbs up", or a description of your finger rule
  rule: GestureRule;
  holdMs: number;        // how long the gesture must be held
  clip: string;          // path inside the extension, e.g. "reactions/party-time.gif" ("" for text and draw)
  mime: string;          // image/gif, image/webp or image/png ("" for text and draw)
  text?: string;         // a text sticker instead of an animation, e.g. "BRB"
  draw?: DrawStyle;      // air drawing instead of an animation (always lasts while you hold the gesture)
  color?: string;        // sticker or line colour, "#rrggbb"
  seconds: Duration;
  placement: Placement;
  layer: Layer;
  size: number;          // width as a fraction of the picture (not used for "full")
}

/** One reaction, as written by the build into dist/reactions/reactions.json. */
export interface ReactionDef extends ReactionStep {
  then: FollowUp | null; // a combo's second step, e.g. open palm (fireball) then fist (boom)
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
