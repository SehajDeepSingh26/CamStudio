/**
 * Everything that gets painted onto the outgoing camera video: mirror, blurred or image
 * background, the person cutout (full frame or corner tile), freeze snapshot, and privacy
 * screens. It only draws; deciding *what* to draw each frame is the pipeline's job.
 */
import type { Settings } from '../shared/settings';
import type { ScreenFrame } from './screen-source';

export interface LiveOptions {
  screen?: ScreenFrame | null; // show this screen as the picture, with you as a corner tile
  keepPerson?: boolean;        // build your cutout even if this feed doesn't need it (screen share tile)
  holdPerson?: boolean;        // reuse the last cutout (camera frozen while the screen stays live)
  hidePerson?: boolean;        // keep the background/screen but omit the camera cutout
  vanish?: number;             // snap progress 0..1; drives the backdrop change while you hide
  backdrop?: HTMLCanvasElement | null; // saved picture of the empty room (unmirrored), if any
}

export interface PersonBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

const smooth01 = (t: number) => { const x = t < 0 ? 0 : t > 1 ? 1 : t; return x * x * (3 - 2 * x); };

export class Compositor {
  readonly canvas = document.createElement('canvas');
  private ctx = this.canvas.getContext('2d', { alpha: false })!;
  private person = document.createElement('canvas'); // you, cut out from the background
  private personReady = false;
  private frozen = document.createElement('canvas'); // last live frame, used for freeze
  private room = document.createElement('canvas');   // the live picture with you cut out (vanish only)
  private bg: HTMLImageElement | null = null;
  private bgSrc: string | null = null;

  get width() { return this.canvas.width; }
  get height() { return this.canvas.height; }

  /** The cutout of you (already mirrored if mirror is on), for the screen share's camera tile. */
  get personLayer(): HTMLCanvasElement | null { return this.personReady ? this.person : null; }

  personBounds(s: Settings, screen: boolean): PersonBounds | null {
    if (screen) {
      return s.screenLayout === 'none' ? null : this.tileBounds(s.screenLayout, s.screenTileScale);
    }
    return s.layout === 'full'
      ? { x: 0, y: 0, width: this.width, height: this.height }
      : this.tileBounds(s.layout, s.tileScale);
  }

  resizeTo(w: number, h: number): void {
    if (!w || !h || (this.canvas.width === w && this.canvas.height === h)) return;
    this.canvas.width = this.person.width = this.frozen.width = this.room.width = w;
    this.canvas.height = this.person.height = this.frozen.height = this.room.height = h;
  }

  /** Loads the background image when the chosen image changes. */
  setBackgroundImage(dataUrl: string | null): void {
    if (dataUrl === this.bgSrc) return;
    this.bgSrc = dataUrl;
    this.bg = null;
    if (!dataUrl) return;
    const img = new Image();
    img.onload = () => { if (this.bgSrc === dataUrl) this.bg = img; };
    img.src = dataUrl;
  }

  /** Unmodified camera picture (used when the extension is switched off). */
  drawRaw(video: HTMLVideoElement): void {
    this.personReady = false;
    this.ctx.drawImage(video, 0, 0, this.width, this.height);
  }

  /**
   * Normal frame: mirror, plus background replacement / tile layout when a mask is available.
   * With `screen`, the screen becomes the picture and you appear as a corner tile on top.
   */
  drawLive(video: HTMLVideoElement, mask: HTMLCanvasElement | null, s: Settings, opts: LiveOptions = {}): void {
    const { ctx } = this;
    const { screen = null, keepPerson = false, holdPerson = false, hidePerson = false, vanish = 0, backdrop = null } = opts;
    if (!holdPerson) this.personReady = false;

    if (screen) {
      this.drawScreenMode(video, mask, s, screen, holdPerson, hidePerson);
      return;
    }

    const ownCutout = s.bgMode !== 'none' || s.layout !== 'full';
    if (hidePerson) {
      if (mask) this.buildPerson(video, mask, s.mirror);
      this.paintVanishBackdrop(video, mask, s, vanish, backdrop);
      return;
    }

    if (!mask || !(ownCutout || keepPerson)) {
      this.drawMirrored(ctx, video, s.mirror);
      return;
    }

    this.buildPerson(video, mask, s.mirror);
    if (!ownCutout) {
      this.drawMirrored(ctx, video, s.mirror);
      return;
    }

    this.paintBackground(video, s);
    if (s.layout === 'full') ctx.drawImage(this.person, 0, 0);
    else this.drawTile(s.layout, s.tileScale);
  }

  /** Privacy screen: heavy blur of the camera, or plain black. */
  drawPrivacy(video: HTMLVideoElement, s: Settings): void {
    const { ctx, width: w, height: h } = this;
    this.personReady = false;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, w, h);
    if (s.privacyStyle === 'blur') {
      ctx.filter = 'blur(48px) brightness(0.7)';
      this.drawMirrored(ctx, video, s.mirror);
      ctx.filter = 'none';
    }
  }

  /** Remembers the current output so freeze can keep re-sending it. */
  takeSnapshot(): void {
    this.frozen.getContext('2d')!.drawImage(this.canvas, 0, 0);
  }

  drawFrozen(): void {
    this.ctx.drawImage(this.frozen, 0, 0);
  }

  // --- helpers -------------------------------------------------------------

  /** The screen fills the frame (letterboxed, never cropped); you sit in a corner if a layout is chosen. */
  private drawScreenMode(video: HTMLVideoElement, mask: HTMLCanvasElement | null, s: Settings,
                         screen: ScreenFrame, holdPerson: boolean, hidePerson: boolean): void {
    const { ctx, width: w, height: h } = this;
    ctx.fillStyle = '#0c0d10';
    ctx.fillRect(0, 0, w, h);
    const scale = Math.min(w / screen.w, h / screen.h);
    const sw = screen.w * scale, sh = screen.h * scale;
    ctx.drawImage(screen.src, (w - sw) / 2, (h - sh) / 2, sw, sh);

    if (s.screenLayout === 'none') return;
    if (hidePerson) {
      if (!holdPerson && mask) this.buildPerson(video, mask, s.mirror);
      return;
    }
    if (!holdPerson) {
      if (!mask) return; // segmentation still loading: screen only for now
      this.buildPerson(video, mask, s.mirror);
    }
    this.drawTile(s.screenLayout, s.screenTileScale);
  }

  /** Your cutout in a bottom corner, sitting on the bottom edge. */
  private drawTile(layout: 'bottom-left' | 'bottom-right', scale: number): void {
    const bounds = this.tileBounds(layout, scale);
    this.ctx.drawImage(this.person, bounds.x, bounds.y, bounds.width, bounds.height);
  }

  private tileBounds(layout: 'bottom-left' | 'bottom-right', scale: number): PersonBounds {
    const { width: w, height: h } = this;
    const width = w * scale, height = h * scale;
    const margin = w * 0.02;
    const x = layout === 'bottom-left' ? margin : w - width - margin;
    return { x, y: h - height, width, height };
  }

  /** Cut yourself out: draw the video, then keep only the pixels the mask says are you. */
  private buildPerson(video: HTMLVideoElement, mask: HTMLCanvasElement, mirror: boolean): void {
    const p = this.person.getContext('2d')!;
    p.globalCompositeOperation = 'source-over';
    p.clearRect(0, 0, this.width, this.height);
    this.drawMirrored(p, video, mirror);
    p.globalCompositeOperation = 'destination-in';
    // Soften the mask edge. The mask is much smaller than the picture, so the softening grows with
    // the picture size (about 4px at 720p, never below 2px); a fixed 2px left a stepped edge.
    p.filter = `blur(${Math.max(2, (this.height / 720) * 4).toFixed(1)}px)`;
    p.imageSmoothingQuality = 'high';
    this.drawMirrored(p, mask, mirror);
    p.filter = 'none';
    p.globalCompositeOperation = 'source-over';
    this.personReady = true;
  }

  private paintBackground(video: HTMLVideoElement, s: Settings): void {
    const { ctx, width: w, height: h } = this;
    if (s.bgMode === 'image' && this.bg) {
      // "cover" fit: fill the frame, cropping overflow
      const scale = Math.max(w / this.bg.width, h / this.bg.height);
      const bw = this.bg.width * scale, bh = this.bg.height * scale;
      ctx.drawImage(this.bg, (w - bw) / 2, (h - bh) / 2, bw, bh);
    } else if (s.bgMode === 'blur') {
      ctx.filter = `blur(${s.blurPx * (h / 720)}px)`;
      this.drawMirrored(ctx, video, s.mirror);
      ctx.filter = 'none';
    } else {
      ctx.fillStyle = '#16181d';
      ctx.fillRect(0, 0, w, h);
    }
  }

  /**
   * What is behind you while you vanish. The picture slowly changes from "the live room" to
   * "the saved empty room" (or a dark backdrop if none was saved), so only you appear to go.
   * A chosen background image is already empty, so it is left alone.
   */
  private paintVanishBackdrop(video: HTMLVideoElement, mask: HTMLCanvasElement | null, s: Settings,
                              progress: number, saved: HTMLCanvasElement | null): void {
    const { ctx, width: w, height: h } = this;
    if (s.bgMode === 'image' && this.bg) { this.paintBackground(video, s); return; }
    const blurred = s.bgMode === 'blur';
    const blur = `blur(${s.blurPx * (h / 720)}px)`;

    // 1. Where the picture ends up.
    if (saved?.width) {
      if (blurred) ctx.filter = blur;
      this.drawMirrored(ctx, saved, s.mirror);
      ctx.filter = 'none';
    } else if (blurred) {
      this.paintBackground(video, s);                 // nothing saved: the blurred live feed stays
      return;
    } else {
      ctx.fillStyle = '#16181d';
      ctx.fillRect(0, 0, w, h);
    }

    // 2. The live room on top, fading out as you go.
    const mix = smooth01((progress - 0.1) / 0.8);
    if (mix >= 1) return;
    ctx.globalAlpha = 1 - mix;
    if (blurred) {
      ctx.filter = blur;
      this.drawMirrored(ctx, video, s.mirror);
      ctx.filter = 'none';
    } else {
      this.drawRoom(video, mask, s.mirror);
    }
    ctx.globalAlpha = 1;
  }

  /** The live picture with you cut out (a hole where you stand); the whole picture if there is no mask. */
  private drawRoom(video: HTMLVideoElement, mask: HTMLCanvasElement | null, mirror: boolean): void {
    if (!mask) { this.drawMirrored(this.ctx, video, mirror); return; }
    const r = this.room.getContext('2d')!;
    r.globalCompositeOperation = 'source-over';
    r.clearRect(0, 0, this.width, this.height);
    this.drawMirrored(r, video, mirror);
    r.globalCompositeOperation = 'destination-out';
    r.filter = 'blur(3px)';                           // a slightly wider hole, so no outline of you is left
    this.drawMirrored(r, mask, mirror);
    this.drawMirrored(r, mask, mirror);
    r.filter = 'none';
    r.globalCompositeOperation = 'source-over';
    this.ctx.drawImage(this.room, 0, 0);
  }

  private drawMirrored(ctx: CanvasRenderingContext2D, src: CanvasImageSource, mirror: boolean): void {
    ctx.save();
    if (mirror) { ctx.translate(this.width, 0); ctx.scale(-1, 1); }
    ctx.drawImage(src, 0, 0, this.width, this.height);
    ctx.restore();
  }
}
