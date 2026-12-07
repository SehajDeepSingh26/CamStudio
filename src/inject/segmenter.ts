/**
 * Wraps MediaPipe's person segmenter. Give it a video, get back a small canvas whose alpha channel
 * is "how much of this pixel is you". Loads lazily on first use, records exactly why it failed
 * (shown in the studio's diagnostics), tries the GPU first and silently falls back to the CPU,
 * and never throws into the render loop.
 */
import { FilesetResolver, ImageSegmenter } from '@mediapipe/tasks-vision';
import { loadOneAtATime } from './mp-queue';

/** If the background shows instead of you, flip this to true. */
const INVERT_MASK = false;
const INPUT_WIDTH = 256; // segmentation runs on a small copy of the frame for speed
/**
 * Call cameras are 16:9, so we use the model made for that shape (input 256x144). The square model
 * squashes a 16:9 frame first, which made faces close to the camera come out patchy. The square
 * model stays as a fallback in case the landscape file is missing.
 */
const MODEL_FILES = ['models/selfie_segmenter_landscape.tflite', 'models/selfie_segmenter.tflite'];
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

  /** Starts loading in the background; safe to call every frame. */
  ensureLoaded(assetBase: string): void {
    if (this.status !== 'idle' || !assetBase) return;
    this.status = 'loading';
    loadOneAtATime(() => this.load(assetBase))
      .then(() => (this.status = 'ready'))
      .catch((err) => this.fail('load', err));
  }

  private async load(assetBase: string): Promise<void> {
    this.fileset = await FilesetResolver.forVisionTasks(assetBase + 'wasm');
    this.modelPath = await this.pickModel(assetBase);
    try {
      this.model = await this.make('GPU');
    } catch (err) {
      console.warn('[CamStudio] GPU segmentation unavailable, using CPU:', err);
      this.model = await this.make('CPU');
    }
    console.info(`[CamStudio] Person model ready: ${this.modelPath.split('/').pop()} (${this.delegate})`);
  }

  /** The first model file that is actually there. */
  private async pickModel(assetBase: string): Promise<string> {
    for (const file of MODEL_FILES) {
      try {
        if ((await fetch(assetBase + file)).ok) return assetBase + file;
      } catch { /* try the next one */ }
    }
    return assetBase + MODEL_FILES[MODEL_FILES.length - 1];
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
    if (this.status !== 'ready' || !this.model || !video.videoWidth) return null;

    const w = INPUT_WIDTH;
    const h = Math.max(1, Math.round((w * video.videoHeight) / video.videoWidth));
    if (this.input.width !== w || this.input.height !== h) {
      this.input.width = this.mask.width = w;
      this.input.height = this.mask.height = h;
    }
    this.input.getContext('2d')!.drawImage(video, 0, 0, w, h);

    let ok = false;
    try {
      this.model.segmentForVideo(this.input, performance.now(), (result) => {
        const masks = result.confidenceMasks;
        if (!masks?.length) return;
        // Two masks = [background, person]; a single mask = person confidence.
        const raw = masks[masks.length > 1 ? 1 : 0].getAsFloat32Array();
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
        ok = true;
      });
    } catch (err) {
      if (this.delegate === 'GPU') this.switchToCpu(err);
      else this.fail('run', err);
      return null;
    }
    return ok ? this.mask : null;
  }
}
