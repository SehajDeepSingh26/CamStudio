/**
 * Air drawing: a glowing line that follows your index fingertip while you hold the gesture.
 *   laser: a short trail that fades in about half a second, with a bright dot at your fingertip.
 *   pen:   lines stay for a few seconds, then fade (for circling or underlining something).
 * Drawn as plain canvas lines over the finished frame, from the hand tracking that is already
 * running: no images and no extra AI, so it costs almost nothing.
 */
import type { DrawStyle } from '../shared/reactions';
import type { Point } from './reaction-rules';

type Rect = { x: number; y: number; width: number; height: number };

interface Style { color: string; keepMs: number; fadeMs: number; width: number }
const STYLES: Record<DrawStyle, Style> = {
  laser: { color: '#ff2d2d', keepMs: 0, fadeMs: 450, width: 0.012 },   // width: fraction of your picture's width
  pen: { color: '#00e5ff', keepMs: 2500, fadeMs: 800, width: 0.008 },
};
const SMOOTH = 0.5;      // how far each fingertip reading moves the line (lower = smoother but laggier)
const MAX_POINTS = 200;  // more than a pen line keeps (3.3 s at about 30 readings a second)
const TIP_MS = 200;      // the fingertip dot shows while readings are this fresh
const LEVELS = 12;       // fading is drawn in this many steps (one canvas path each, so it stays cheap)
const MIN_STEP = 0.003;  // a fingertip that moved less than this (fraction of the picture) adds no new point

interface Dot { x: number; y: number; t: number; first: boolean } // first = start of a new stroke

/** Mixes a "#rrggbb" colour with white (amount 0..1). */
function lighten(hex: string, amount: number): string {
  const n = parseInt(hex.slice(1), 16);
  const mix = (c: number) => Math.round(c + (255 - c) * amount);
  return `rgb(${mix((n >> 16) & 255)}, ${mix((n >> 8) & 255)}, ${mix(n & 255)})`;
}

/** A half disc at `at`, on the side away from `from`: a round line end that doesn't overlap the line. */
function halfDisc(path: Path2D, at: Point, from: Point, r: number): void {
  const a = Math.atan2(at.y - from.y, at.x - from.x);
  path.moveTo(at.x + r * Math.cos(a - Math.PI / 2), at.y + r * Math.sin(a - Math.PI / 2));
  path.arc(at.x, at.y, r, a - Math.PI / 2, a + Math.PI / 2);
  path.closePath();
}

export class Trail {
  private dots: Dot[] = [];
  private tip: Point | null = null;  // smoothed fingertip; null = pen lifted
  private tipAt = -Infinity;
  private style: Style;
  private glow: string;
  private core: string;

  constructor(style: DrawStyle, color?: string) {
    this.style = STYLES[style];
    const c = color && /^#[0-9a-f]{6}$/i.test(color) ? color : this.style.color;
    this.glow = c;
    this.core = lighten(c, 0.55);
  }

  /** How long a bit of line stays visible, ms. */
  get lifeMs(): number { return this.style.keepMs + this.style.fadeMs; }

  /** True once every line has faded away. */
  done(now: number): boolean {
    return !this.dots.length || now - this.dots[this.dots.length - 1].t > this.lifeMs;
  }

  /** Adds a fingertip reading (0..1 in the camera picture) taken at `t`. */
  add(at: Point, t: number): void {
    const lifted = !this.tip;
    const p = lifted ? at : { x: this.tip!.x + (at.x - this.tip!.x) * SMOOTH, y: this.tip!.y + (at.y - this.tip!.y) * SMOOTH };
    this.tip = p;
    this.tipAt = t;
    const last = this.dots[this.dots.length - 1];
    // A finger held still adds nothing (fewer points, and the line's end keeps facing the right way).
    if (!lifted && last && Math.hypot(p.x - last.x, p.y - last.y) < MIN_STEP) return;
    this.dots.push({ x: p.x, y: p.y, t, first: lifted });
    if (this.dots.length > MAX_POINTS) this.dots.splice(0, this.dots.length - MAX_POINTS);
  }


  /** The gesture dropped out for a moment: the next reading starts a new stroke. */
  lift(): void { this.tip = null; }

  /** Draws the lines into `area` (where your picture is), mirrored like your picture if needed. */
  draw(ctx: CanvasRenderingContext2D, now: number, area: Rect, mirror: boolean): void {
    const { keepMs, fadeMs } = this.style;
    let old = 0;
    while (old < this.dots.length && now - this.dots[old].t > this.lifeMs) old++;
    if (old) this.dots.splice(0, old);
    const showTip = !!this.tip && now - this.tipAt < TIP_MS;
    if (!this.dots.length && !showTip) return;

    const level = (d: Dot) => {
      const age = now - d.t;
      const a = age <= keepMs ? 1 : 1 - (age - keepMs) / fadeMs;
      return Math.max(0, Math.min(LEVELS, Math.ceil(a * LEVELS)));
    };
    // In output pixels. A segment (from the dot before) fades with its newer end.
    const pts = this.dots.map((d) => ({ x: area.x + (mirror ? 1 - d.x : d.x) * area.width, y: area.y + d.y * area.height, l: level(d), first: d.first }));
    const w = Math.max(2, area.width * this.style.width);

    ctx.save();
    ctx.beginPath();
    ctx.rect(area.x, area.y, area.width, area.height);
    ctx.clip();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'butt'; // flat where one fade step meets the next, so the see-through glow isn't painted twice
    // A wide faint glow, then a bright core. Segments that have faded the same amount share one path.
    for (const [width, color, alpha] of [[w * 2.6, this.glow, 0.35], [w, this.core, 1]] as const) {
      ctx.lineWidth = width;
      ctx.strokeStyle = ctx.fillStyle = color;
      for (let l = 1; l <= LEVELS; l++) {
        const line = new Path2D(), ends = new Path2D();
        let any = false, open = false;
        for (let k = 1; k < pts.length; k++) {
          const a = pts[k - 1], b = pts[k];
          if (b.first || b.l !== l) { open = false; continue; }
          if (!open) line.moveTo(a.x, a.y);
          line.lineTo(b.x, b.y);
          open = any = true;
          // Round ends only where a line really starts or stops.
          if (k === 1 || a.first) halfDisc(ends, a, b, width / 2);
          if (k === pts.length - 1 || pts[k + 1].first) halfDisc(ends, b, a, width / 2);
        }
        if (!any) continue;
        ctx.globalAlpha = alpha * (l / LEVELS);
        ctx.stroke(line);
        ctx.fill(ends);
      }
    }
    if (showTip) {
      const x = area.x + (mirror ? 1 - this.tip!.x : this.tip!.x) * area.width, y = area.y + this.tip!.y * area.height;
      ctx.globalAlpha = 0.35;
      ctx.fillStyle = this.glow;
      ctx.beginPath(); ctx.arc(x, y, w * 2.2, 0, Math.PI * 2); ctx.fill();
      ctx.globalAlpha = 1;
      ctx.fillStyle = this.core;
      ctx.beginPath(); ctx.arc(x, y, w * 0.9, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }
}
