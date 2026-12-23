/**
 * CamStudio's invisible helper frame. Some sites (Microsoft Teams) block WebAssembly and outside
 * scripts in the page, so MediaPipe cannot run there. This page belongs to the extension, so the
 * site's rules do not apply to it. It starts one worker per model (ai-worker.ts), so the person and
 * hand models run side by side, and passes messages between the page and the workers. It is only
 * created on sites that need it (see src/inject/ai-frame-client.ts); everywhere else the models run
 * in the page as before.
 *
 * Messages with the page (all tagged `camstudioAi: 1`):
 *   page -> frame  { type: 'load', kind }                       load a model
 *                  { type: 'run', kind, t, w, h, frame }        process one frame (ImageBitmap, transferred)
 *   frame -> page  { type: 'hello' }                            the helper is running
 *                  { type: 'loaded', kind, delegate, model }    or { type: 'failed', kind, error }
 *                  { type: 'result', kind, t, w, h, data | hand } or { type: 'error', kind, error }
 */
type Kind = 'person' | 'hand';

// Only the page that embedded us gets our replies.
const parentOrigin = location.ancestorOrigins?.[0] ?? '*';
const workers = new Map<Kind, Worker>();

function toPage(msg: Record<string, unknown>): void {
  const data = msg.data;
  parent.postMessage({ camstudioAi: 1, ...msg }, parentOrigin, data instanceof Float32Array ? [data.buffer] : []);
}

function workerFor(kind: Kind): Worker {
  let worker = workers.get(kind);
  if (!worker) {
    worker = new Worker('ai-worker.js');
    worker.onmessage = (e) => toPage(e.data);
    worker.onerror = (e) => toPage({ type: 'failed', kind, error: `helper worker error: ${e.message}` });
    workers.set(kind, worker);
  }
  return worker;
}

window.addEventListener('message', (e) => {
  if (e.source !== parent || !e.data?.camstudioAi) return;
  const m = e.data;
  if (m.kind !== 'person' && m.kind !== 'hand') return;
  if (m.type === 'load') {
    workerFor(m.kind).postMessage({ type: 'load', kind: m.kind });
  } else if (m.type === 'run' && m.frame instanceof ImageBitmap) {
    const { kind, t, w, h, frame } = m;
    const hands = m.hands === 2 ? 2 : 1;
    workerFor(kind).postMessage({ type: 'run', kind, t, w, h, frame, hands }, [frame]);
  }
});

toPage({ type: 'hello' });
