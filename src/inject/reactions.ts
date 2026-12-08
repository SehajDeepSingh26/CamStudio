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
 * Reactions never play while you are vanished, frozen or in privacy mode.
 */
import type { Settings } from '../shared/settings';
import type { Placement, ReactionDef, ReactionsFile } from '../shared/reactions';
import { measureHand, ReactionTrigger, type Point } from './reaction-rules';

const MAX_WIDTH = 480;       // frames are stored at most this wide (memory; they are small on screen anyway)
const MAX_FRAMES = 90;       // longer animations keep every 2nd/3rd frame
const FADE_IN_MS = 150;
const FADE_OUT_MS = 250;
const ONCE_MIN_MS = 1000;    // "play once" is still shown at least this long...
const ONCE_MAX_MS = 5000;    // ...and at most this long
const FOLLOW = 0.35;         // how quickly a near-hand animation follows your hand (0..1 per frame)
const DEFAULT_SIZE: Record<Placement, number> = {
  full: 1, center: 0.6, 'top-left': 0.35, 'top-right': 0.35, 'bottom-left': 0.35, 'bottom-right': 0.35, 'near-hand': 0.3,
};

interface Clip { frames: ImageBitmap[]; ends: number[]; total: number; width: number; height: number }
interface Playing { def: ReactionDef; clip: Clip; start: number; end: number; at: Point | null }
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

export class Reactions {
  private defs: ReactionDef[] | null = null;
  private loadingList = false;
  private clips = new Map<string, Clip | 'loading' | 'failed'>();
  private trigger = new ReactionTrigger();
  private playing: Playing | null = null;
  private hand: Point | null = null;   // palm centre, 0..1 in the camera picture
  private allowed = false;

  constructor(private getSettings: () => Settings, private getAssetBase: () => string) {}

  /** True if at least one reaction is switched on (so hand tracking must run). Also preloads them. */
  wanted(s: Settings): boolean {
    const on = this.enabled(s);
    for (const def of on) this.preload(def);
    this.release(s);
    return on.length > 0;
  }

  /** The pipeline says whether reactions may play right now (not vanished, frozen or private). */
  setAllowed(allowed: boolean): void {
    if (allowed === this.allowed) return;
    this.allowed = allowed;
    if (!allowed) { this.playing = null; this.trigger.reset(); }
  }

  /** True while a reaction that sits behind you is playing: the pipeline must cut you out. */
  get needsCutout(): boolean {
    return this.playing?.def.layer === 'behind';
  }

  /** One hand reading from the hand tracker (null = no hand). `t` is when the frame was taken. */
  onHand(lm: Point[] | null, w: number, h: number, t: number): void {
    const shape = lm ? measureHand(lm, w, h) : null;
    if (shape) this.hand = shape.center;
    if (this.playing && performance.now() >= this.playing.end) this.finish();
    if (!this.allowed || this.playing) return;
    const ready = this.enabled(this.getSettings()).filter((d) => typeof this.clips.get(d.id) === 'object');
    if (!ready.length) return;
    const def = this.trigger.feed(shape, t, ready);
    if (!def) return;
    const clip = this.clips.get(def.id) as Clip;
    const start = performance.now();
    const length = def.seconds !== null
      ? def.seconds * 1000
      : Math.min(ONCE_MAX_MS, Math.max(ONCE_MIN_MS, clip.total));
    this.playing = { def, clip, start, end: start + length, at: this.hand };
  }

  /**
   * Draws the playing reaction on top of the finished frame. For "behind", you are drawn again on
   * top of it from your cut-out (`person`, placed at `personAt`); if that isn't ready this frame,
   * the reaction waits a frame rather than covering you.
   */
  draw(ctx: CanvasRenderingContext2D, s: Settings, person: HTMLCanvasElement | null, personAt: Rect | null): void {
    const p = this.playing;
    if (!p) return;
    const now = performance.now();
    if (now >= p.end) { this.finish(); return; }
    if (p.def.layer === 'behind' && !(person && personAt)) return;

    const { width: W, height: H } = ctx.canvas;
    const elapsed = now - p.start;
    const t = elapsed % p.clip.total;
    const index = Math.max(0, p.clip.ends.findIndex((end) => t < end));
    const frame = p.clip.frames[index];

    if (p.def.placement === 'near-hand' && this.hand) {
      const to = this.hand;
      p.at = p.at ? { x: p.at.x + (to.x - p.at.x) * FOLLOW, y: p.at.y + (to.y - p.at.y) * FOLLOW } : to;
    }
    const rect = this.place(p, W, H, s.mirror, personAt);

    ctx.save();
    ctx.globalAlpha = Math.min(1, elapsed / FADE_IN_MS, (p.end - now) / FADE_OUT_MS);
    ctx.drawImage(frame, rect.x, rect.y, rect.width, rect.height);
    ctx.restore();
    if (p.def.layer === 'behind') ctx.drawImage(person!, personAt!.x, personAt!.y, personAt!.width, personAt!.height);
  }

  // --- helpers ---------------------------------------------------------------------------

  private finish(): void {
    this.playing = null;
    this.trigger.finished(performance.now());
  }

  /** Where the animation goes, in output pixels. */
  private place(p: Playing, W: number, H: number, mirror: boolean, personAt: Rect | null): Rect {
    const { clip, def } = p;
    if (def.placement === 'full') {
      const scale = Math.max(W / clip.width, H / clip.height); // cover the frame
      const width = clip.width * scale, height = clip.height * scale;
      return { x: (W - width) / 2, y: (H - height) / 2, width, height };
    }
    const width = W * (def.size || DEFAULT_SIZE[def.placement]);
    const height = width * (clip.height / clip.width);
    const m = W * 0.03;
    switch (def.placement) {
      case 'top-left': return { x: m, y: m, width, height };
      case 'top-right': return { x: W - width - m, y: m, width, height };
      case 'bottom-left': return { x: m, y: H - height - m, width, height };
      case 'bottom-right': return { x: W - width - m, y: H - height - m, width, height };
      case 'near-hand': {
        if (p.at) {
          // Hand points are in the camera picture; map them to where your picture is drawn.
          const area = personAt ?? { x: 0, y: 0, width: W, height: H };
          const x = area.x + (mirror ? 1 - p.at.x : p.at.x) * area.width;
          const y = area.y + p.at.y * area.height;
          return { x: x - width / 2, y: y - height / 2, width, height };
        }
        break; // no hand seen yet: fall back to the centre
      }
    }
    return { x: (W - width) / 2, y: (H - height) / 2, width, height };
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

  private preload(def: ReactionDef): void {
    if (this.clips.has(def.id)) return;
    this.clips.set(def.id, 'loading');
    decodeClip(this.getAssetBase() + def.clip, def.mime)
      .then((clip) => {
        if (this.clips.get(def.id) !== 'loading') { clip.frames.forEach((f) => f.close()); return; } // switched off meanwhile
        this.clips.set(def.id, clip);
        console.info(`[CamStudio] Reaction "${def.name}" ready (${clip.frames.length} frames, ${Math.round(clip.total)} ms). Hold: ${def.gestureLabel}`);
      })
      .catch((err) => {
        this.clips.set(def.id, 'failed');
        console.warn(`[CamStudio] Reaction "${def.name}" could not load its animation:`, err);
      });
  }

  /** Frees the frames of reactions that were switched off. */
  private release(s: Settings): void {
    const on = s.reactionsOn ?? {};
    for (const [id, clip] of this.clips) {
      if (on[id] || this.playing?.def.id === id) continue;
      if (typeof clip === 'object') clip.frames.forEach((f) => f.close());
      this.clips.delete(id);
    }
  }
}
