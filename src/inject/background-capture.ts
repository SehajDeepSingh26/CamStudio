/**
 * Holds one saved picture of your empty background, in memory only (never written to storage,
 * never uploaded). When you vanish, this is what shows where you were. It expires after
 * BACKGROUND_TTL_MS and is dropped when the camera stops. The picture is stored unmirrored, so
 * it follows the Mirror switch like the live feed does.
 */
import { BACKGROUND_TTL_MS } from '../shared/settings';

export class BackgroundStore {
  /** Called whenever a picture is saved, expires or is cleared. */
  onChange: () => void = () => {};

  private canvas = document.createElement('canvas');
  private at = 0;
  private timer: number | undefined;

  /** When the current picture was taken (Date.now()), or null if there isn't one. */
  get capturedAt(): number | null { return this.at || null; }

  /** The saved picture, or null if none was taken or it has expired. */
  get(): HTMLCanvasElement | null {
    if (!this.at) return null;
    if (Date.now() - this.at > BACKGROUND_TTL_MS) { this.clear(); return null; }
    return this.canvas;
  }

  save(video: HTMLVideoElement): boolean {
    if (!video.videoWidth || !video.videoHeight) return false;
    this.canvas.width = video.videoWidth;
    this.canvas.height = video.videoHeight;
    this.canvas.getContext('2d')!.drawImage(video, 0, 0);
    this.at = Date.now();
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.clear(), BACKGROUND_TTL_MS + 250);
    console.info('[CamStudio] Background captured; kept in memory for a while');
    this.onChange();
    return true;
  }

  clear(): void {
    window.clearTimeout(this.timer);
    if (!this.at) return;
    this.at = 0;
    this.canvas.width = this.canvas.height = 0; // free the memory
    this.onChange();
  }
}

export const backgroundStore = new BackgroundStore();
