/**
 * Reactions: hold a gesture and a short animation plays on your camera (it is drawn into the video,
 * so others see it). The list comes from reactions/reactions.json, bundled at build time; each
 * reaction is switched on in the popup. See reactions/README.md.
 *
 * Animations are GIF, animated WebP or APNG. They are fetched from the extension and decoded frame
 * by frame with the browser's ImageDecoder, which works on every site, including Meet and Teams
 * (whose page rules would block playing a video file). Decoding happens once, when a reaction is
 * switched on, so it starts instantly when you make the gesture.
 *
 * A reaction can last as long as you hold its gesture ("seconds": "hold"), and can be a combo: a
 * second gesture made while it plays (or just after) plays a second animation in its place, e.g.
 * open palm = a fireball on your hand, then a fist = boom.
 *
 * Instead of an animation, a reaction can be a text sticker ("text": "BRB", drawn here once and
 * popped in).
 *
 * With a two-hand reaction on (pray or clap), your hands close together belong to it: while they are,
 * the one-hand reactions (open palm, wave, ...) wait, so they can't steal the moment.
 *
 * Reactions never play while you are vanished, frozen or in privacy mode.
 */
import type { Settings } from '../shared/settings';
import type { Extra, FollowUp, Placement, ReactionDef, ReactionsFile, ReactionStep } from '../shared/reactions';
import { ClapTracker, ComboWatch, describeShape, matches, measureHand, palmGap, ReactionTrigger, snapStarting, WaveTracker, type HandShape, type Point } from './reaction-rules';

const MAX_WIDTH = 480;       // frames are stored at most this wide (memory; they are small on screen anyway)
const MAX_FRAMES = 90;       // longer animations keep every 2nd/3rd frame
const FADE_IN_MS = 150;
const FADE_OUT_MS = 250;
const ONCE_MIN_MS = 1000;    // "play once" is still shown at least this long...
const ONCE_MAX_MS = 5000;    // ...and at most this long
const HOLD_MAX_MS = 10000;   // "hold" reactions stop after this long even if you keep holding
const HOLD_GRACE_MS = 300;   // a "hold" reaction survives the gesture dropping out this long
const FOLLOW = 0.35;         // how quickly a near-hand or fingertip animation follows you (0..1 per frame)
const SNAP_QUIET_MS = 700;   // with the snap on: no reactions this long after a snap pinch was seen
const READING_LOG_MS = 2000; // how often the console may say what hand shape it sees...
const BUSY_LOG_MS = 500;     // ...and while a reaction plays or a combo waits for its second gesture
const STEADY_MAX = 2.5;      // a hand moving faster than this (hand sizes per second) can't start a reaction
const HANDS_NEAR = 3;        // both palms closer than this (in hand sizes) = a two-hand gesture may be on its way...
const HANDS_LINGER_MS = 500; // ...and the one-hand reactions keep waiting this long after (touching hands blur)
const ALONE_MS = 1000;       // a "one hand only" gesture (OK) counts only once no second hand was seen this long:
                             // pressed or clasped hands often merge into one tracked hand for a while
const TEXT_MS = 2500;        // a text sticker shows this long unless "seconds" says otherwise
const POP_MS = 300;          // ...after popping in over this long
const TEXT_HEIGHT = 0.16;    // a text sticker's height as a fraction of the picture (0.26 in the centre)
const STICKER_COLOR = '#7c4dff';
const INDEX_TIP = 8;         // the hand tracker's point for the index fingertip
const DEFAULT_SIZE: Record<Placement, number> = {
  full: 1, center: 0.6, 'top-left': 0.35, 'top-right': 0.35, 'bottom-left': 0.35, 'bottom-right': 0.35, 'near-hand': 0.3, fingertip: 0.2,
};

/** Decoded frames, each with the time it ends. `sticker` = a text sticker: shown once, popping in. */
interface Clip { frames: ImageBitmap[]; ends: number[]; total: number; width: number; height: number; sticker?: boolean }
/** One animation on screen: what it is, its frames, and where it is (for ones that follow you). */
interface Shown { def: Pick<ReactionStep, 'id' | 'name' | 'placement' | 'layer' | 'size'>; clip: Clip; at: Point | null }
interface Playing extends Shown {
  def: ReactionStep; start: number; end: number; heldAt: number;
  ending: boolean;      // a "hold" reaction whose gesture was let go
  extras: Shown[];      // its "also" animations, shown alongside
}
type Rect = { x: number; y: number; width: number; height: number };

/** Decodes an animated image into frames, each with the time (ms) at which it ends. */
async function decodeClip(url: string, mime: string): Promise<Clip> {
  if (typeof ImageDecoder === 'undefined') throw new Error('this browser cannot decode animated images (needs Chrome 94+)');
  const res = await fetch(url);
  if (!res.ok) throw new Error(`could not load ${url} (HTTP ${res.status})`);
  const decoder = new ImageDecoder({ data: await res.arrayBuffer(), type: mime });
  try {
    await decoder.tracks.ready;
    const count = Math.max(1, decoder.tracks.selectedTrack?.frameCount ?? 1);
    const step = Math.ceil(count / MAX_FRAMES);
    const frames: ImageBitmap[] = [];
    const ends: number[] = [];
    let total = 0;
    for (let i = 0; i < count; i += step) {
      const { image } = await decoder.decode({ frameIndex: i });
      const scale = Math.min(1, MAX_WIDTH / image.displayWidth);
      frames.push(await createImageBitmap(image, {
        resizeWidth: Math.max(1, Math.round(image.displayWidth * scale)),
        resizeHeight: Math.max(1, Math.round(image.displayHeight * scale)),
      }));
      // Frame time is in microseconds. Like browsers do, treat a missing or tiny delay as 100 ms.
      const ms = (image.duration ?? 0) / 1000;
      total += (ms >= 20 ? ms : 100) * step;
      ends.push(total);
      image.close();
    }
    return { frames, ends, total, width: frames[0].width, height: frames[0].height };
  } finally {
    decoder.close();
  }
}

/** Draws a text sticker once: bold text on a coloured, white-edged label with a soft shadow. */
async function makeTextClip(text: string, color = STICKER_COLOR): Promise<Clip> {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d')!;
  let px = 96;
  const font = () => `900 ${px}px "Segoe UI Black", "Segoe UI", system-ui, -apple-system, Roboto, Arial, sans-serif`;
  ctx.font = font();
  const wide = ctx.measureText(text).width;
  if (wide > 860) px = Math.max(36, Math.floor((px * 860) / wide)); // long text: smaller letters
  ctx.font = font();
  const textWidth = ctx.measureText(text).width;
  const border = Math.round(px * 0.08), shadow = Math.round(px * 0.16);
  const boxW = textWidth + px * 0.9, boxH = px * 1.5;
  canvas.width = Math.ceil(boxW + 2 * (border + shadow));
  canvas.height = Math.ceil(boxH + 2 * (border + shadow));
  const x = border + shadow, y = border + shadow, r = Math.min(boxH / 2, px * 0.4);

  ctx.shadowColor = 'rgba(0, 0, 0, 0.35)';
  ctx.shadowBlur = shadow;
  ctx.shadowOffsetY = shadow * 0.3;
  ctx.fillStyle = '#ffffff';
  ctx.beginPath(); ctx.roundRect(x - border, y - border, boxW + 2 * border, boxH + 2 * border, r + border); ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.fillStyle = color;
  ctx.beginPath(); ctx.roundRect(x, y, boxW, boxH, r); ctx.fill();
  const n = parseInt(color.slice(1), 16);
  const light = 0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) > 165;
  ctx.fillStyle = light ? '#1d1d24' : '#ffffff';  // readable on any colour
  ctx.font = font();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + boxW / 2, y + boxH / 2 + px * 0.04);

  const bitmap = await createImageBitmap(canvas);
  return { frames: [bitmap], ends: [TEXT_MS], total: TEXT_MS, width: bitmap.width, height: bitmap.height, sticker: true };
}

export class Reactions {
  private defs: ReactionDef[] | null = null;
  private loadingList = false;
  private clips = new Map<string, Clip | 'loading' | 'failed'>();
  private trigger = new ReactionTrigger();
  private combo = new ComboWatch<FollowUp>();
  private wave = new WaveTracker();
  private clap = new ClapTracker();
  private last: { t: number; x: number; y: number; hands: number } | null = null; // previous palm position, in hand sizes
  private speed = 0;                                                // palm speed, hand sizes per second
  private handsNearAt = -Infinity;     // when both palms were last seen close together
  private twoHandsAt = -Infinity;      // when a second hand was last seen at all
  private playing: Playing | null = null;
  private hand: Point | null = null;   // palm centre, 0..1 in the camera picture
  private finger: Point | null = null; // index fingertip, 0..1 in the camera picture
  private allowed = false;
  private snapQuietUntil = 0;
  private lastReading = '';
  private lastReadingAt = -Infinity;

  constructor(private getSettings: () => Settings, private getAssetBase: () => string) {}

  /** True if at least one reaction is switched on (so hand tracking must run). Also preloads them. */
  wanted(s: Settings): boolean {
    const on = this.enabled(s);
    const keep = new Set<string>();
    for (const def of on) {
      for (const step of [def, def.then, ...(def.also ?? [])]) if (step) { this.preload(step); keep.add(step.id); }
    }
    this.release(keep);
    return on.length > 0;
  }

  /** The pipeline says whether reactions may play right now (not vanished, frozen or private). */
  setAllowed(allowed: boolean): void {
    if (allowed === this.allowed) return;
    this.allowed = allowed;
    if (!allowed) { this.playing = null; this.trigger.reset(); this.combo.disarm(); this.wave.reset(); this.clap.reset(); }
  }

  /** True while a reaction that sits behind you is playing: the pipeline must cut you out. */
  get needsCutout(): boolean {
    const p = this.playing;
    return !!p && (p.def.layer === 'behind' || p.extras.some((x) => x.def.layer === 'behind'));
  }

  /** True if a switched-on reaction needs both hands (pray or clap), so the tracker must follow two. */
  needsTwoHands(s: Settings): boolean {
    return this.enabled(s).some((d) => [d, d.then].some((x) => !!x && twoHanded(x)));
  }

  /**
   * One hand reading from the hand tracker (null = no hand), and your other hand when both are
   * tracked. `t` is when the frame was taken.
   */
  onHand(lm: Point[] | null, w: number, h: number, t: number, second: Point[] | null = null): void {
    const shape = lm ? measureHand(lm, w, h) : null;
    if (shape && second) shape.other = measureHand(second, w, h);
    if (shape) this.hand = shape.center;
    if (lm) this.finger = { x: lm[INDEX_TIP].x, y: lm[INDEX_TIP].y };
    const now = performance.now();
    if (this.playing && now >= this.playing.end) this.finish(now);
    if (!this.allowed) return;
    const s = this.getSettings();
    const ready = this.enabled(s).filter((d) => this.loaded(d));
    if (!ready.length) return;
    // A snap pinch: let the snap have the hand, and don't read the moment after it as a gesture.
    if (shape && s.gestureSnap && snapStarting(shape)) {
      if (t >= this.snapQuietUntil) console.info('[CamStudio] Reactions: snap pinch seen, reactions wait');
      this.snapQuietUntil = t + SNAP_QUIET_MS;
    }
    const seen = t < this.snapQuietUntil ? null : shape;
    this.track(seen, t);
    const steady = this.speed <= STEADY_MAX;
    if (seen) this.logReading(seen, t, steady);
    // Both hands close together, with a two-hand reaction on: only the two-hand reactions count now.
    if (seen && palmGap(seen) < HANDS_NEAR) this.handsNearAt = t;
    if (shape?.other) this.twoHandsAt = t;
    const twoHandsOnly = t - this.handsNearAt < HANDS_LINGER_MS && ready.some(twoHanded);
    if (twoHandsOnly) this.wave.reset(); // clapping swings your hand left and right too
    const waved = !twoHandsOnly && this.wave.feed(seen, t);
    const clapped = this.clap.feed(seen, t);

    // A "hold" reaction lasts while you keep its gesture, then fades out.
    const p = this.playing;
    if (p?.def.seconds === 'hold') {
      const held = !!seen && matches(p.def.rule, seen) && (!twoHandsOnly || twoHanded(p.def));
      if (held) p.heldAt = t;
      if (!held && t - p.heldAt > HOLD_GRACE_MS && !p.ending) {
        p.ending = true;
        console.info(`[CamStudio] Reaction "${p.def.name}" ending: ${p.def.gestureLabel} no longer seen`);
        p.end = Math.min(p.end, now + FADE_OUT_MS);
      }
    }
    // A combo's second gesture replaces the first animation straight away. That gesture belongs to
    // the combo: while it waits, and until you let go after it fired, it starts nothing else (the
    // fist that made the boom must not start the aura when the boom ends).
    const next = this.combo.feed(seen, t);
    if (next) {
      this.trigger.forget(); // you clearly let go of the first gesture
      this.trigger.holdOff(next.rule, t);
      this.start(next, now, t);
      return;
    }
    this.trigger.reserve(this.combo.gesture);
    // A moving gesture (wave, clap) needs no hold: it fires when the movement is complete. It is
    // deliberate, so it skips the quiet time after a reaction, and it takes over from a "hold"
    // reaction: raising your hand to wave shows an open palm first, which may start the fireball.
    // A wave only takes over one made with an open hand, never one with folded fingers like rock on
    // (shaking a 🤘 to the music must keep the rock on).
    const moved = waved ? 'wave' : clapped ? 'clap' : null;
    const moveDef = moved ? ready.find((d) => d.rule.motion === moved) : undefined;
    const p2 = this.playing;
    const held = p2?.def.seconds === 'hold' && (moved === 'clap' || openHanded(p2.def)) ? p2.def : null;
    if (moveDef && (!this.playing || held)) {
      console.info(`[CamStudio] Reaction "${moveDef.name}" triggered (${moved}${held ? `, in place of "${held.name}"` : ''})`);
      this.trigger.reset();
      this.start(moveDef, now, t);
      return;
    }
    if (this.playing) return;
    let candidates = twoHandsOnly ? ready.filter(twoHanded) : ready;
    if (t - this.twoHandsAt < ALONE_MS) candidates = candidates.filter((d) => !d.rule.oneHand);
    const def = this.trigger.feed(seen, t, candidates, steady);
    if (def) this.start(def, now, t);
  }

  /**
   * Keeps the palm's speed up to date (in hand sizes per second, so distance doesn't matter). With
   * both hands in view it follows the point between them: with your palms together, which hand the
   * tracker calls the first can swap, and that jump isn't a movement.
   */
  private track(shape: HandShape | null, t: number): void {
    if (!shape) { this.last = null; this.speed = 0; return; }
    const o = shape.other;
    const c = o ? { x: (shape.center.x + o.center.x) / 2, y: (shape.center.y + o.center.y) / 2 } : shape.center;
    const at = { t, x: c.x / shape.span.x, y: c.y / shape.span.y, hands: o ? 2 : 1 };
    const dt = this.last ? t - this.last.t : 0;
    if (this.last && this.last.hands !== at.hands) {
      // a hand came or went: the point jumps, so keep the speed as it was
    } else if (this.last && dt > 0 && dt < 400) {
      const v = (Math.hypot(at.x - this.last.x, at.y - this.last.y) / dt) * 1000;
      this.speed = this.speed * 0.4 + v * 0.6; // a little smoothing against tracking jitter
    } else {
      this.speed = 0;
    }
    this.last = at;
  }

  /**
   * Draws the playing reaction on top of the finished frame. For "behind", you are drawn again on
   * top of it from your cut-out (`person`, placed at `personAt`); if that isn't ready this frame,
   * the reaction waits a frame rather than covering you.
   */
  draw(ctx: CanvasRenderingContext2D, s: Settings, person: HTMLCanvasElement | null, personAt: Rect | null): void {
    const now = performance.now();
    const { width: W, height: H } = ctx.canvas;
    const p = this.playing;
    if (!p) return;
    if (now >= p.end) { this.finish(now); return; }
    const shown: Shown[] = [p, ...p.extras];
    const behind = shown.filter((x) => x.def.layer === 'behind');
    if (behind.length && !(person && personAt)) return;

    // Behind you first, then you (from your cut-out), then the rest on top.
    for (const x of behind) this.drawShown(ctx, x, p, now, W, H, s.mirror, personAt);
    if (behind.length) ctx.drawImage(person!, personAt!.x, personAt!.y, personAt!.width, personAt!.height);
    for (const x of shown) if (x.def.layer !== 'behind') this.drawShown(ctx, x, p, now, W, H, s.mirror, personAt);
  }

  /** Draws one animation of the playing reaction `p` (its own, or its "also"), fading with it. */
  private drawShown(ctx: CanvasRenderingContext2D, x: Shown, p: Playing, now: number, W: number, H: number,
    mirror: boolean, personAt: Rect | null): void {
    const elapsed = now - p.start;
    const t = x.clip.sticker ? Math.min(elapsed, x.clip.total - 1) : elapsed % x.clip.total;
    const index = Math.max(0, x.clip.ends.findIndex((end) => t < end));
    const frame = x.clip.frames[index];

    const to = this.follows(x.def);
    if (to) {
      x.at = x.at ? { x: x.at.x + (to.x - x.at.x) * FOLLOW, y: x.at.y + (to.y - x.at.y) * FOLLOW } : to;
    }
    let rect = this.place(x, W, H, mirror, personAt);

    ctx.save();
    ctx.globalAlpha = Math.min(1, elapsed / FADE_IN_MS, (p.end - now) / FADE_OUT_MS);
    if (x.clip.sticker) {
      // Pop in with a little overshoot, slightly tilted like a sticker.
      const k = Math.min(1, elapsed / POP_MS), c = 1.70158;
      const scale = 0.3 + 0.7 * (1 + (c + 1) * (k - 1) ** 3 + c * (k - 1) ** 2);
      const cx = rect.x + rect.width / 2, cy = rect.y + rect.height / 2;
      ctx.translate(cx, cy);
      ctx.rotate(-0.05);
      rect = { x: (-rect.width * scale) / 2, y: (-rect.height * scale) / 2, width: rect.width * scale, height: rect.height * scale };
    }
    ctx.drawImage(frame, rect.x, rect.y, rect.width, rect.height);
    ctx.restore();
  }

  // --- helpers ---------------------------------------------------------------------------

  /** Says in the console what hand shape it sees, when that changes (at most every 2 s). */
  private logReading(shape: ReturnType<typeof measureHand>, t: number, steady: boolean): void {
    const reading = describeShape(shape) + (steady ? '' : ' - moving');
    const every = this.playing || this.combo.armed ? BUSY_LOG_MS : READING_LOG_MS;
    if (reading === this.lastReading || t - this.lastReadingAt < every) return;
    this.lastReading = reading;
    this.lastReadingAt = t;
    console.info(`[CamStudio] Reactions: hand reads ${reading}`);
  }

  private start(step: ReactionStep, now: number, t: number): void {
    const clip = this.clips.get(step.id);
    if (typeof clip !== 'object') return; // a follow-up whose animation failed to load
    const length = step.seconds === 'hold' ? HOLD_MAX_MS
      : step.seconds !== null ? step.seconds * 1000
      : Math.min(ONCE_MAX_MS, Math.max(ONCE_MIN_MS, clip.total));
    const extras: Shown[] = [];
    for (const also of (step as ReactionDef).also ?? []) {
      const alsoClip = this.clips.get(also.id);
      if (typeof alsoClip === 'object') extras.push({ def: also, clip: alsoClip, at: this.follows(also) });
      else console.warn(`[CamStudio] Reaction "${step.name}": its "also" animation ${also.name} isn't loaded, so it doesn't show`);
    }
    this.playing = {
      def: step, clip, start: now, end: now + length, at: this.follows(step), heldAt: t, ending: false,
      extras,
    };
    const then = (step as ReactionDef).then;
    if (then && this.loaded(then)) {
      this.combo.arm(then);
      console.info(`[CamStudio] Reaction "${step.name}": make ${then.gestureLabel} for its second animation`);
    } else {
      if (then) console.warn(`[CamStudio] Reaction "${step.name}": its second animation isn't loaded, so the combo is off`);
      this.combo.disarm();
    }
  }

  private finish(now: number): void {
    const p = this.playing;
    this.playing = null;
    this.trigger.finished(now);
    if (p?.def.seconds === 'hold' && !p.ending && now - p.start >= HOLD_MAX_MS) {
      console.info(`[CamStudio] Reaction "${p.def.name}" stopped after ${HOLD_MAX_MS / 1000} s; lower your hand to use it again`);
    }
    if (this.combo.armed) {
      this.combo.firstEnded(now);
      const next = (p?.def as ReactionDef | undefined)?.then;
      if (next) console.info(`[CamStudio] Reaction "${p!.def.name}" ended; ${next.gestureLabel} still counts for ${next.withinMs / 1000} s`);
    }
  }

  private loaded(step: ReactionStep | Extra): boolean {
    return typeof this.clips.get(step.id) === 'object';
  }

  /** Where the animation goes, in output pixels. */
  private place(p: Shown, W: number, H: number, mirror: boolean, personAt: Rect | null): Rect {
    const { clip, def } = p;
    let placement = def.placement;
    let width: number;
    if (clip.sticker) {
      // Text: sized by its height, so the letters are the same size however long the text is.
      if (placement === 'full') placement = 'center';
      width = def.size ? W * def.size : (H * (placement === 'center' ? 0.26 : TEXT_HEIGHT) * clip.width) / clip.height;
      width = Math.min(width, W * 0.9);
    } else if (placement === 'full') {
      const scale = Math.max(W / clip.width, H / clip.height); // cover the frame
      const width = clip.width * scale, height = clip.height * scale;
      return { x: (W - width) / 2, y: (H - height) / 2, width, height };
    } else {
      width = W * (def.size || DEFAULT_SIZE[placement]);
    }
    const height = width * (clip.height / clip.width);
    const m = W * 0.03;
    switch (placement) {
      case 'top-left': return { x: m, y: m, width, height };
      case 'top-right': return { x: W - width - m, y: m, width, height };
      case 'bottom-left': return { x: m, y: H - height - m, width, height };
      case 'bottom-right': return { x: W - width - m, y: H - height - m, width, height };
      case 'near-hand':
      case 'fingertip': {
        if (p.at) {
          // Hand points are in the camera picture; map them to where your picture is drawn.
          const area = personAt ?? { x: 0, y: 0, width: W, height: H };
          const x = area.x + (mirror ? 1 - p.at.x : p.at.x) * area.width;
          const y = area.y + p.at.y * area.height;
          // On your fingertip: the animation's bottom edge rests on it (a sticker leaves a small gap).
          // A raised finger is often near the top of the picture: then an animation may run a little
          // off the top (its top is usually just glow or rays) rather than cover your finger. Text
          // stays fully in the picture.
          if (placement === 'fingertip') {
            const gap = clip.sticker ? area.height * 0.04 : 0;
            return { x: x - width / 2, y: Math.max(clip.sticker ? m : -height * 0.2, y - height - gap), width, height };
          }
          // A sticker sits just above your hand rather than over it.
          if (clip.sticker) return { x: x - width / 2, y: Math.max(m, y - height - area.height * 0.12), width, height };
          return { x: x - width / 2, y: y - height / 2, width, height };
        }
        break; // no hand seen yet: fall back to the centre
      }
    }
    return { x: (W - width) / 2, y: (H - height) / 2, width, height };
  }

  /** The point a moving animation follows: your palm for near-hand, your index fingertip for fingertip. */
  private follows(step: Pick<ReactionStep, 'placement'>): Point | null {
    return step.placement === 'near-hand' ? this.hand : step.placement === 'fingertip' ? this.finger : null;
  }

  private enabled(s: Settings): ReactionDef[] {
    if (!this.defs) { this.loadList(); return []; }
    const on = s.reactionsOn ?? {};
    return this.defs.filter((d) => on[d.id]);
  }

  private loadList(): void {
    const base = this.getAssetBase();
    if (this.loadingList || !base) return;
    this.loadingList = true;
    fetch(base + 'reactions/reactions.json')
      .then((r) => (r.ok ? (r.json() as Promise<ReactionsFile>) : { reactions: [] }))
      .then((file) => {
        this.defs = Array.isArray(file.reactions) ? file.reactions : [];
        console.info(`[CamStudio] Reactions available: ${this.defs.length ? this.defs.map((d) => d.name).join(', ') : 'none'}`);
      })
      .catch((err) => {
        this.defs = [];
        console.warn('[CamStudio] Could not load the reactions list:', err);
      });
  }

  private preload(def: ReactionStep | Extra): void {
    if (this.clips.has(def.id)) return;
    const gesture = 'gestureLabel' in def ? ` Gesture: ${def.gestureLabel}` : '';
    this.clips.set(def.id, 'loading');
    const making = def.text !== undefined ? makeTextClip(def.text, def.color) : decodeClip(this.getAssetBase() + def.clip, def.mime);
    making
      .then((clip) => {
        if (this.clips.get(def.id) !== 'loading') { clip.frames.forEach((f) => f.close()); return; } // switched off meanwhile
        this.clips.set(def.id, clip);
        const what = clip.sticker ? `text "${def.text}"` : `${clip.frames.length} frames, ${Math.round(clip.total)} ms`;
        console.info(`[CamStudio] Reaction "${def.name}" ready (${what}).${gesture}`);
      })
      .catch((err) => {
        this.clips.set(def.id, 'failed');
        console.warn(`[CamStudio] Reaction "${def.name}" could not load its animation:`, err);
      });
  }

  /** Frees the frames of reactions that were switched off. */
  private release(keep: Set<string>): void {
    for (const [id, clip] of this.clips) {
      if (keep.has(id) || this.playing?.def.id === id || this.playing?.extras.some((x) => x.def.id === id)) continue;
      if (typeof clip === 'object') clip.frames.forEach((f) => f.close());
      this.clips.delete(id);
    }
  }
}

/** A reaction made with an open hand: its rule folds neither the middle nor the ring finger (e.g. open palm). */
function openHanded(step: ReactionStep): boolean {
  return step.rule.fingers.middle !== 'down' && step.rule.fingers.ring !== 'down';
}

/** A reaction made with both hands: palms pressed together, or a clap. */
function twoHanded(step: ReactionStep): boolean {
  return !!step.rule.together || step.rule.motion === 'clap';
}
