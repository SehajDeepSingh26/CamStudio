/**
 * Wraps MediaPipe's person segmenter. Give it a video, get back a small canvas whose alpha channel
 * is "how much of this pixel is you". Loads lazily on first use, records exactly why it failed
 * (shown in the studio's diagnostics), tries the GPU first and silently falls back to the CPU,
 * and never throws into the render loop. On sites that block MediaPipe in the page (Teams) the model
 * runs in CamStudio's hidden helper frame instead, and the mask arrives about a frame later.
 */
import { FilesetResolver, ImageSegmenter } from '@mediapipe/tasks-vision';
import { pickPersonModel } from '../shared/ai-models';
import { loadInFrame, sendToFrame, whereToRunAi, type AiResult } from './ai-frame-client';
import { loadOneAtATime } from './mp-queue';

/** If the background shows instead of you, flip this to true. */
const INVERT_MASK = false;
const INPUT_WIDTH = 256; // segmentation runs on a small copy of the frame for speed
/**
 * The model gives "how sure am I that this is you" (0..1). Using that directly made the parts it
 * was only half sure about (often the face in dim or back light) half see-through. Below MASK_LOW
 * counts as background, above MASK_HIGH as fully you, with a smooth ramp between.
 */
const MASK_LOW = 0.1;
const MASK_HIGH = 0.5;
/**
 * Each frame's mask is blended with the previous one, so edges (hair, head coverings, shoulders)
 * stop flickering in and out. 0 = no blending; higher = steadier but trails fast movement slightly.
 */
const MASK_STEADY = 0.35;
const firm = (p: number) => {
  const t = Math.min(1, Math.max(0, (p - MASK_LOW) / (MASK_HIGH - MASK_LOW)));
  return t * t * (3 - 2 * t);
};

type Status = 'idle' | 'loading' | 'ready' | 'failed';
type Delegate = 'GPU' | 'CPU';
type Fileset = Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>;

export class Segmenter {
  status: Status = 'idle';
  delegate: Delegate | '' = '';
  lastError = '';

  private model: ImageSegmenter | null = null;
  private fileset: Fileset | null = null;
  private modelPath = '';
  private input = document.createElement('canvas');
  private mask = document.createElement('canvas');
  private steady: Float32Array | null = null; // blended confidence from recent frames
  private steadyAt = 0;                       // when it was last updated
  private inFrame = false;                    // the model runs in the helper frame, not here
  private frameMask = false;                  // the helper frame has sent at least one mask

  /** Starts loading in the background; safe to call every frame. */
  ensureLoaded(assetBase: string): void {
    if (this.status !== 'idle' || !assetBase) return;
    this.status = 'loading';
    whereToRunAi()
      .then((where) => (where === 'frame' ? this.loadInFrame(assetBase) : loadOneAtATime(() => this.load(assetBase))))
      .then(() => (this.status = 'ready'))
      .catch((err) => this.fail('load', err));
  }

  private async loadInFrame(assetBase: string): Promise<void> {
    const info = await loadInFrame(assetBase, 'person',
      (r) => this.onFrameResult(r),
      (err) => this.fail('run (helper frame)', err));
    this.inFrame = true;
    this.delegate = info.delegate === 'CPU' ? 'CPU' : 'GPU';
    console.info(`[CamStudio] Person model ready: ${info.model} (${info.delegate}, in CamStudio's helper frame)`);
  }

  private onFrameResult(r: AiResult): void {
    if (!r.data || r.data.length !== r.w * r.h) return;
    this.paintMask(r.data, r.w, r.h);
    this.frameMask = true;
  }

  private async load(assetBase: string): Promise<void> {
    this.fileset = await FilesetResolver.forVisionTasks(assetBase + 'wasm');
    this.modelPath = await pickPersonModel(assetBase);
    try {
      this.model = await this.make('GPU');
    } catch (err) {
      console.warn('[CamStudio] GPU segmentation unavailable, using CPU:', err);
      this.model = await this.make('CPU');
    }
    console.info(`[CamStudio] Person model ready: ${this.modelPath.split('/').pop()} (${this.delegate})`);
  }

  private async make(delegate: Delegate): Promise<ImageSegmenter> {
    const model = await ImageSegmenter.createFromOptions(this.fileset!, {
      baseOptions: { modelAssetPath: this.modelPath, delegate },
      runningMode: 'VIDEO',
      outputConfidenceMasks: true,
      outputCategoryMask: false,
    });
    this.delegate = delegate;
    return model;
  }

  private fail(where: string, err: unknown): void {
    this.status = 'failed';
    this.lastError = `${where}: ${err instanceof Error ? err.message : String(err)}`;
    console.warn('[CamStudio] Segmentation unavailable, background effects disabled:', err);
  }

  /** If the GPU model errors while running, rebuild it on the CPU and carry on. */
  private switchToCpu(err: unknown): void {
    console.warn('[CamStudio] GPU segmentation failed while running, switching to CPU:', err);
    this.lastError = `gpu run: ${err instanceof Error ? err.message : String(err)}`;
    this.status = 'loading';
    loadOneAtATime(() => this.make('CPU'))
      .then((m) => { this.model = m; this.status = 'ready'; })
      .catch((e) => this.fail('cpu rebuild', e));
  }

  /** Returns a mask canvas (alpha = person), or null while the model isn't ready. */
  segment(video: HTMLVideoElement): HTMLCanvasElement | null {
    if (this.status !== 'ready' || (!this.model && !this.inFrame) || !video.videoWidth) return null;

    const w = INPUT_WIDTH;
    const h = Math.max(1, Math.round((w * video.videoHeight) / video.videoWidth));
    if (this.input.width !== w || this.input.height !== h) {
      this.input.width = this.mask.width = w;
      this.input.height = this.mask.height = h;
      this.frameMask = false;
    }
    this.input.getContext('2d')!.drawImage(video, 0, 0, w, h);

    if (this.inFrame) {
      // The helper frame answers asynchronously; until then, the latest mask it sent is used.
      sendToFrame('person', this.input, performance.now());
      return this.frameMask ? this.mask : null;
    }

    let ok = false;
    try {
      this.model!.segmentForVideo(this.input, performance.now(), (result) => {
        const masks = result.confidenceMasks;
        if (!masks?.length) return;
        // Two masks = [background, person]; a single mask = person confidence.
        this.paintMask(masks[masks.length > 1 ? 1 : 0].getAsFloat32Array(), w, h);
        ok = true;
      });
    } catch (err) {
      if (this.delegate === 'GPU') this.switchToCpu(err);
      else this.fail('run', err);
      return null;
    }
    return ok ? this.mask : null;
  }

  /** Turns the model's confidence (one value per pixel) into the mask canvas's alpha channel. */
  private paintMask(raw: Float32Array, w: number, h: number): void {
    if (this.mask.width !== w || this.mask.height !== h) {
      this.mask.width = w;
      this.mask.height = h;
    }
    const ctx = this.mask.getContext('2d')!;
    const img = ctx.createImageData(w, h);
    // Start fresh on the first frame, after a size change, or after a pause (effect switched off).
    const now = performance.now();
    let fresh = 1 - MASK_STEADY;
    if (!this.steady || this.steady.length !== raw.length || now - this.steadyAt > 500) {
      this.steady = new Float32Array(raw.length);
      fresh = 1;
    }
    this.steadyAt = now;
    const steady = this.steady;
    for (let i = 0; i < raw.length; i++) {
      const p = INVERT_MASK ? 1 - raw[i] : raw[i];
      steady[i] = steady[i] * (1 - fresh) + p * fresh;
      img.data[i * 4 + 3] = Math.round(firm(steady[i]) * 255);
    }
    ctx.putImageData(img, 0, 0);
  }
}
