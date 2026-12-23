/**
 * Runs ONE CamStudio model (person or hand) on its own thread, inside the helper frame. The person
 * and hand models each get a worker so they run side by side instead of taking turns: in testing,
 * taking turns on one thread cut the person mask from ~25 to ~12 updates a second.
 *
 * Messages (from/to ai-frame.ts):
 *   in   { type: 'load', kind }                    { type: 'run', kind, t, w, h, frame }
 *   out  { type: 'loaded', kind, delegate, model } { type: 'failed', kind, error }
 *        { type: 'result', kind, t, w, h, data | hand } { type: 'error', kind, error }
 */
import { FilesetResolver, HandLandmarker, ImageSegmenter } from '@mediapipe/tasks-vision';
import { HAND_MODEL_FILE, HAND_OPTIONS, pickPersonModel } from '../shared/ai-models';

type Kind = 'person' | 'hand';
type Delegate = 'GPU' | 'CPU';

const scope = self as unknown as {
  postMessage(msg: unknown, transfer?: Transferable[]): void;
  addEventListener(type: 'message', fn: (e: MessageEvent) => void): void;
};
const base = new URL('./', location.href).href;   // chrome-extension://<id>/

let person: ImageSegmenter | null = null;
let hand: HandLandmarker | null = null;
let handCount = 1;                 // hands the model follows now
let changing = false;              // switching between one and two hands
let cannotChange = 0;              // a hand count that failed to switch to (stay as we are)
let loading: Promise<{ delegate: Delegate; model: string }> | null = null;
let lastT = 0;

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

async function withGpuFallback<T>(kind: Kind, make: (d: Delegate) => Promise<T>): Promise<[T, Delegate]> {
  try {
    return [await make('GPU'), 'GPU'];
  } catch (err) {
    console.warn(`[CamStudio helper] GPU ${kind} model unavailable, using CPU:`, err);
    return [await make('CPU'), 'CPU'];
  }
}

async function load(kind: Kind): Promise<{ delegate: Delegate; model: string }> {
  const files = await FilesetResolver.forVisionTasks(base + 'wasm');
  if (kind === 'person') {
    const path = await pickPersonModel(base);
    const [model, delegate] = await withGpuFallback(kind, (d) => ImageSegmenter.createFromOptions(files, {
      baseOptions: { modelAssetPath: path, delegate: d },
      runningMode: 'VIDEO',
      outputConfidenceMasks: true,
      outputCategoryMask: false,
    }));
    person = model;
    return { delegate, model: path.split('/').pop()! };
  }
  const [model, delegate] = await withGpuFallback(kind, (d) => HandLandmarker.createFromOptions(files, {
    ...HAND_OPTIONS,
    baseOptions: { modelAssetPath: base + HAND_MODEL_FILE, delegate: d },
  }));
  hand = model;
  return { delegate, model: HAND_MODEL_FILE.split('/').pop()! };
}

function run(m: { kind: Kind; t: number; w: number; h: number; frame: ImageBitmap; hands?: number }): void {
  const { kind, w, h, frame } = m;
  const t = (lastT = Math.max(lastT + 1, m.t)); // MediaPipe needs strictly increasing timestamps
  try {
    if (kind === 'person') {
      if (!person) throw new Error('person model not loaded');
      let data: Float32Array | null = null;
      person.segmentForVideo(frame, t, (result) => {
        const masks = result.confidenceMasks;
        if (!masks?.length) return;
        // Two masks = [background, person]; a single mask = person confidence. Copy it out: the
        // mask is only valid inside this callback.
        data = new Float32Array(masks[masks.length > 1 ? 1 : 0].getAsFloat32Array());
      });
      const out = data as Float32Array | null;
      scope.postMessage({ type: 'result', kind, t: m.t, w, h, data: out }, out ? [out.buffer] : []);
    } else {
      if (!hand) throw new Error('hand model not loaded');
      const want = m.hands === 2 ? 2 : 1;
      if (want !== handCount && want !== cannotChange) {
        // Following one hand or two: switch the model, and skip frames until it's done.
        if (!changing) {
          changing = true;
          hand.setOptions({ numHands: want })
            .then(() => { handCount = want; }, () => { cannotChange = want; })
            .finally(() => { changing = false; });
        }
        scope.postMessage({ type: 'result', kind, t: m.t, w, h, hand: null, skipped: true });
        return;
      }
      const hands = hand.detectForVideo(frame, t).landmarks.map((lm) => lm.map(({ x, y, z }) => ({ x, y, z })));
      scope.postMessage({ type: 'result', kind, t: m.t, w, h, hand: hands[0] ?? null, hands });
    }
  } catch (err) {
    scope.postMessage({ type: 'error', kind, error: message(err) });
  } finally {
    frame.close();
  }
}

scope.addEventListener('message', (e) => {
  const m = e.data;
  if (m?.kind !== 'person' && m?.kind !== 'hand') return;
  if (m.type === 'load') {
    (loading ??= load(m.kind)).then(
      (info) => scope.postMessage({ type: 'loaded', kind: m.kind, ...info }),
      (err) => { loading = null; scope.postMessage({ type: 'failed', kind: m.kind, error: message(err) }); });
  } else if (m.type === 'run' && m.frame instanceof ImageBitmap) {
    run(m);
  }
});
