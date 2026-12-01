/**
 * One ScreenPipeline per screen share. It passes your shared screen through a canvas so it can
 * (a) freeze the shared picture while your camera tile stays live, (b) black it out when panic
 * privacy is on, and (c) place your camera cutout in a bottom corner, presenter-style.
 */
import type { Settings } from '../shared/settings';
import { createPlayer, linkLifecycle, startTicker } from './stream-utils';

export class ScreenPipeline {
  readonly output: MediaStream;
  onStop: () => void = () => {};

  private canvas = document.createElement('canvas');
  private ctx = this.canvas.getContext('2d', { alpha: false })!;
  private frozen = document.createElement('canvas'); // the screen as it was when you froze it
  private video: HTMLVideoElement;
  private ticker: { stop(): void } | null = null;
  private alive = true;
  private hasSnapshot = false;

  constructor(
    private source: MediaStream,
    private getSettings: () => Settings,
    private getCameraPerson: () => HTMLCanvasElement | null,
  ) {
    const track = this.canvas.captureStream(30).getVideoTracks()[0];
    this.output = new MediaStream([track, ...source.getAudioTracks()]); // keep shared tab audio
    linkLifecycle(source.getVideoTracks()[0], track, () => this.destroy());
    this.video = createPlayer(new MediaStream(source.getVideoTracks()));
  }

  async start(): Promise<void> {
    await this.video.play();
    this.render();
    this.ticker = startTicker(() => this.render(), 30);
  }

  /** Stops processing but leaves the real camera/screen running, so the original stream can still be used. */
  abandon(): void {
    if (!this.alive) return;
    this.alive = false;
    this.ticker?.stop();
    this.video.srcObject = null;
  }

  destroy(): void {
    if (!this.alive) return;
    this.alive = false;
    this.ticker?.stop();
    this.source.getTracks().forEach((t) => t.stop()); // ends Chrome's "sharing" indicator
    this.video.srcObject = null;
    this.onStop();
  }

  private render(): void {
    if (!this.alive) return;
    const s = this.getSettings();
    const v = this.video;
    const { ctx, canvas } = this;

    if (!s.screenFreeze) this.hasSnapshot = false;
    if (!(s.screenFreeze && this.hasSnapshot) && v.videoWidth &&
        (canvas.width !== v.videoWidth || canvas.height !== v.videoHeight)) {
      canvas.width = v.videoWidth;
      canvas.height = v.videoHeight;
    }
    if (!canvas.width) return;

    if (!s.enabled) { ctx.drawImage(v, 0, 0, canvas.width, canvas.height); return; }

    if (s.privacy && s.privacyCoversScreen) {
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      return;
    }

    if (s.screenFreeze) {
      if (!this.hasSnapshot) {
        this.frozen.width = canvas.width;
        this.frozen.height = canvas.height;
        this.frozen.getContext('2d')!.drawImage(v, 0, 0, canvas.width, canvas.height);
        this.hasSnapshot = true;
      }
      ctx.drawImage(this.frozen, 0, 0, canvas.width, canvas.height);
    } else {
      ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
    }

    if (s.screenLayout !== 'none' && !s.snapHidden) this.drawCameraTile(s);
  }

  /** Your cutout in a bottom corner, keeping its proportions, sitting on the bottom edge. */
  private drawCameraTile(s: Settings): void {
    const person = this.getCameraPerson();
    if (!person || !person.width) return;
    const w = this.canvas.width, h = this.canvas.height;
    const tw = w * s.screenTileScale;
    const th = tw * (person.height / person.width);
    const margin = w * 0.015;
    const x = s.screenLayout === 'bottom-left' ? margin : w - tw - margin;
    this.ctx.drawImage(person, x, h - th, tw, th);
  }
}
