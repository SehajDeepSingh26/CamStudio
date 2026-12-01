/**
 * A screen capture that feeds the *camera* picture ("screen in camera"). It plays the captured
 * screen in a hidden video, hands out its current frame, and can hold a still copy for freeze.
 * One shared instance per page; the camera pipeline asks it for a frame on every tick.
 */
import { createPlayer } from './stream-utils';

export interface ScreenFrame { src: CanvasImageSource; w: number; h: number }

export class ScreenSource {
  /** Called when the capture ends on its own (e.g. user clicks "Stop sharing"). */
  onEnded: () => void = () => {};
  /** Called whenever a screen is attached or released. */
  onChange: () => void = () => {};

  get active(): boolean { return this.video !== null; }

  private stream: MediaStream | null = null;
  private video: HTMLVideoElement | null = null;
  private frozen = document.createElement('canvas');
  private hasSnapshot = false;

  async attach(stream: MediaStream): Promise<void> {
    this.detach();
    this.stream = stream;
    this.video = createPlayer(stream);
    stream.getVideoTracks()[0].addEventListener('ended', () => { this.detach(); this.onEnded(); });
    await this.video.play();
    this.onChange();
  }

  /** Stops the capture and releases it (removes Chrome's "sharing" indicator). */
  detach(): void {
    const wasActive = this.active;
    this.stream?.getTracks().forEach((t) => t.stop());
    if (this.video) this.video.srcObject = null;
    this.stream = null;
    this.video = null;
    this.hasSnapshot = false;
    if (wasActive) this.onChange();
  }

  /** Current screen picture (live, or the held frame while frozen); null if nothing is attached. */
  frame(freeze: boolean): ScreenFrame | null {
    const v = this.video;
    if (!v || !v.videoWidth) return null;
    if (!freeze) {
      this.hasSnapshot = false;
      return { src: v, w: v.videoWidth, h: v.videoHeight };
    }
    if (!this.hasSnapshot) {
      this.frozen.width = v.videoWidth;
      this.frozen.height = v.videoHeight;
      this.frozen.getContext('2d')!.drawImage(v, 0, 0);
      this.hasSnapshot = true;
    }
    return { src: this.frozen, w: this.frozen.width, h: this.frozen.height };
  }
}

export const screenSource = new ScreenSource();
