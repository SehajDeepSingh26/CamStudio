/**
 * The "snapped away" animation, driven by ONE progress value p (0 = you are visible, 1 = gone).
 * Every frame p moves toward its target at a fixed speed, so vanishing and returning are exact
 * mirror images of each other, and flipping the target half-way simply reverses the motion from
 * wherever it is (no restart, no jump).
 *
 * Style "dust": your cutout crumbles into blocks that drift away (and fly back on return).
 * Style "fade": your cutout fades out and in.
 * It only paints you; the pipeline/compositor paint the background underneath.
 */
import type { SnapStyle } from '../shared/settings';

type Bounds = { x: number; y: number; width: number; height: number };

const ROWS = 40;              // blocks vertically (columns follow the aspect ratio)
const DISSOLVE_MS = 2600;     // full vanish
const RESTORE_MS = 1500;      // full return
const FADE_MS = 800;          // full fade (either direction)
const SOURCE_BLEND_MS = 250;  // frozen picture to live picture, if you reverse mid-way
const LIFE = 0.38;            // how long one block takes to fly off, as a fraction of the animation

const clamp01 = (n: number) => (n < 0 ? 0 : n > 1 ? 1 : n);
const smooth = (t: number) => { const x = clamp01(t); return x * x * (3 - 2 * x); };

const makeCanvas = () => document.createElement('canvas');

export class SnapEffect {
  private target = false;     // are we heading toward "gone"?
  private p = 0;              // current progress, 0 to 1
  private last = 0;           // time of the previous update (0 = none yet)
  private liveMix = 1;        // which picture feeds the blocks: 0 = frozen at the snap, 1 = live
  private style: SnapStyle = 'dust';
  private needFrozen = false;
  private hasFrozen = false;

  private frozen = makeCanvas();   // you, as you were when the snap happened
  private blend = makeCanvas();    // frozen/live mix (only while reversing mid-way)
  private layer = makeCanvas();    // the part of you that has not crumbled yet

  private w = 0;
  private h = 0;
  private cols = 0;
  private rows = 0;
  private bs = 0;                          // block size in pixels
  private delay = new Float32Array(0);     // when each block leaves (0 to 1)
  private vx = new Float32Array(0);        // sideways drift
  private vy = new Float32Array(0);        // vertical drift (negative = up)
  private life = new Float32Array(0);      // per-frame: how far each block has travelled (0 to 1)
  private flying = new Int32Array(0);      // per-frame: indices of blocks in flight

  /** 0 = fully visible, 1 = fully gone. */
  get progress(): number { return this.p; }
  /** True while you are hidden or the animation is still running (the person layer is not drawn normally). */
  get active(): boolean { return this.p > 0 || this.target; }
  /** True once you are completely gone and nothing is animating. */
  get settled(): boolean { return this.target && this.p >= 1; }

  reset(): void {
    this.target = false; this.p = 0; this.last = 0; this.liveMix = 1;
    this.needFrozen = false; this.hasFrozen = false;
  }

  /** Call once per frame with whether you should be hidden. */
  update(hidden: boolean, now: number, style: SnapStyle): void {
    this.style = style;
    if (this.last === 0) {                     // first frame: start in the right state, no animation
      this.last = now; this.target = hidden; this.p = hidden ? 1 : 0; this.liveMix = 1;
      return;
    }
    const dt = Math.min(100, Math.max(0, now - this.last)); // a stalled tab must not skip the animation
    this.last = now;

    if (hidden !== this.target) {
      this.target = hidden;
      if (hidden && this.p === 0) { this.needFrozen = true; this.hasFrozen = false; this.liveMix = 0; }
      if (!hidden && this.p >= 1) this.liveMix = 1;      // coming back from nothing: build from the live picture
      console.info(`[CamStudio] Snap effect: ${hidden ? 'vanishing' : 'returning'} (from ${Math.round(this.p * 100)}%)`);
    }

    const ms = this.style === 'fade' ? FADE_MS : hidden ? DISSOLVE_MS : RESTORE_MS;
    this.p = clamp01(this.p + (hidden ? dt : -dt) / ms);
    this.liveMix = clamp01(this.liveMix + (hidden ? -dt : dt) / SOURCE_BLEND_MS);
    if (!hidden && this.p === 0) this.hasFrozen = false;
  }

  /** Paints your cutout (or what is left of it) onto the already-painted background. */
  draw(person: HTMLCanvasElement | null, canvas: HTMLCanvasElement, bounds: Bounds | null): void {
    if (!this.active || this.p >= 1 || !person?.width || !bounds) return;
    const ctx = canvas.getContext('2d')!;

    if (this.style === 'fade') {
      ctx.save();
      ctx.globalAlpha = 1 - smooth(this.p);
      ctx.drawImage(person, bounds.x, bounds.y, bounds.width, bounds.height);
      ctx.restore();
      return;
    }
    this.drawDust(person, ctx, canvas.width, canvas.height, bounds);
  }

  private drawDust(person: HTMLCanvasElement, ctx: CanvasRenderingContext2D, w: number, h: number, b: Bounds): void {
    this.ensureGrid(w, h);

    if (this.needFrozen) {                       // freeze you at the moment of the snap
      const f = this.frozen.getContext('2d')!;
      f.clearRect(0, 0, w, h);
      f.drawImage(person, 0, 0);
      this.hasFrozen = true;
      this.needFrozen = false;
    }

    // Which picture the blocks are cut from.
    const mix = this.hasFrozen ? this.liveMix : 1;
    let source: HTMLCanvasElement = person;
    if (mix <= 0) source = this.frozen;
    else if (mix < 1) {
      const bc = this.blend.getContext('2d')!;
      bc.clearRect(0, 0, w, h);
      bc.drawImage(this.frozen, 0, 0);
      bc.globalAlpha = mix;
      bc.drawImage(person, 0, 0);
      bc.globalAlpha = 1;
      source = this.blend;
    }

    // The part of you that has not left yet = the whole picture minus every block that has started.
    const { cols, rows, bs, delay, vx, vy, life, flying } = this;
    const total = cols * rows;
    const lc = this.layer.getContext('2d')!;
    lc.clearRect(0, 0, w, h);
    lc.drawImage(source, 0, 0);
    let n = 0;
    for (let i = 0; i < total; i++) {
      const l = clamp01((this.p - delay[i] * (1 - LIFE)) / LIFE); // 0 = in place, 1 = gone
      life[i] = l;
      if (l <= 0) continue;
      lc.clearRect((i % cols) * bs, Math.floor(i / cols) * bs, bs, bs);
      if (l < 1) flying[n++] = i;
    }

    ctx.save();
    ctx.translate(b.x, b.y);
    ctx.scale(b.width / w, b.height / h);
    ctx.drawImage(this.layer, 0, 0);
    for (let k = 0; k < n; k++) {
      const i = flying[k];
      const l = life[i];
      const drift = smooth(l);
      const x = (i % cols) * bs, y = Math.floor(i / cols) * bs;
      const bw = Math.min(bs, w - x), bh = Math.min(bs, h - y);
      const scale = 1 - 0.7 * l;
      ctx.globalAlpha = (1 - l) * (1 - 0.3 * l);
      ctx.drawImage(source, x, y, bw, bh,
        x + vx[i] * drift * w * 0.35, y + vy[i] * drift * h * 0.35, bw * scale, bh * scale);
    }
    ctx.restore();
  }

  /** (Re)builds the block grid and random drift whenever the frame size changes. */
  private ensureGrid(w: number, h: number): void {
    if (w === this.w && h === this.h) return;
    this.w = w; this.h = h;
    this.frozen.width = this.blend.width = this.layer.width = w;
    this.frozen.height = this.blend.height = this.layer.height = h;
    this.bs = Math.max(4, Math.round(h / ROWS));
    this.cols = Math.ceil(w / this.bs);
    this.rows = Math.ceil(h / this.bs);       // always covers the whole frame
    const total = this.cols * this.rows;
    this.delay = new Float32Array(total);
    this.vx = new Float32Array(total);
    this.vy = new Float32Array(total);
    this.life = new Float32Array(total);
    this.flying = new Int32Array(total);
    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        const i = r * this.cols + c;
        const sweep = (c / this.cols) * 0.7 + (1 - r / this.rows) * 0.1 + Math.random() * 0.35; // wave from the left, with noise
        this.delay[i] = clamp01(sweep / 1.15);
        this.vx[i] = 0.2 + Math.random() * 0.6;                                   // drifts right, like wind
        this.vy[i] = -(0.05 + Math.random() * 0.45) + (Math.random() - 0.5) * 0.1; // and mostly up
      }
    }
  }
}
