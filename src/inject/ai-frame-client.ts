/**
 * Decides where CamStudio's AI models run, and talks to the hidden helper frame when they can't run
 * in the page.
 *
 * Normally (most sites, and Google Meet thanks to trusted-urls.ts) the models run right here in the
 * page, exactly as before. Some sites (Microsoft Teams) block WebAssembly and won't let us vouch for
 * MediaPipe's script, so the models can't start in the page at all. There we add one hidden frame
 * that belongs to the extension (src/ai-frame), where the site's rules don't apply, send it a small
 * copy of each camera frame, and get the person mask or hand landmarks back about a frame later.
 */
import { canVouchForScripts } from './trusted-urls';

export type AiKind = 'person' | 'hand';
export type AiWhere = 'page' | 'frame';

export interface AiResult {
  kind: AiKind;
  t: number;                 // when the frame was taken (performance.now() in the page)
  w: number;
  h: number;
  data?: Float32Array | null; // person: confidence per pixel (w * h)
  hand?: { x: number; y: number; z: number }[] | null; // hand: 21 landmarks, or null = no hand
  hands?: { x: number; y: number; z: number }[][];     // hand: every hand seen (up to two)
  skipped?: boolean;                                    // hand: not looked at (switching hand count)
}

const START_TIMEOUT_MS = 10_000;
const IN_FLIGHT = 2;    // frames of one kind the helper may be working on at once (hides the round trip)
const STALE_MS = 3_000; // a frame with no answer after this long is given up on (so a lost reply can't stall effects)

// --- where to run ---------------------------------------------------------------------------

let decision: Promise<AiWhere> | null = null;

/** 'page' unless this site blocks what MediaPipe needs. Decided once per page. */
export function whereToRunAi(): Promise<AiWhere> {
  return (decision ??= (async (): Promise<AiWhere> => {
    if (!canVouchForScripts()) {
      console.info("[CamStudio] This site blocks CamStudio's scripts in the page; running the AI models in CamStudio's helper frame");
      return 'frame';
    }
    try {
      await WebAssembly.compile(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0])); // smallest valid module
    } catch {
      console.info("[CamStudio] This site blocks WebAssembly in the page; running the AI models in CamStudio's helper frame");
      return 'frame';
    }
    return 'page';
  })());
}

// --- the helper frame ----------------------------------------------------------------------

let frame: HTMLIFrameElement | null = null;
let origin = '';
let started: Promise<void> | null = null;
const loads = new Map<AiKind, { resolve: (v: { delegate: string; model: string }) => void; reject: (e: Error) => void }>();
const listeners = new Map<AiKind, { onResult: (r: AiResult) => void; onError: (e: Error) => void }>();
const inFlight = new Map<AiKind, number[]>(); // send times of frames not answered yet, oldest first
const staging = new Map<AiKind, OffscreenCanvas>();

function onMessage(e: MessageEvent): void {
  if (!frame || e.source !== frame.contentWindow || e.origin !== origin || !e.data?.camstudioAi) return;
  const m = e.data;
  const kind = m.kind as AiKind;
  switch (m.type) {
    case 'loaded':
    case 'failed': {
      const waiting = loads.get(kind);
      loads.delete(kind);
      if (m.type === 'loaded') waiting?.resolve({ delegate: m.delegate, model: m.model });
      else waiting?.reject(new Error(m.error));
      break;
    }
    case 'result':
      inFlight.get(kind)?.shift();
      listeners.get(kind)?.onResult(m as AiResult);
      break;
    case 'error':
      inFlight.get(kind)?.shift();
      listeners.get(kind)?.onError(new Error(m.error));
      break;
  }
}

/** Adds the invisible helper frame (once) and waits until it is running. */
function start(assetBase: string): Promise<void> {
  return (started ??= new Promise<void>((resolve, reject) => {
    origin = new URL(assetBase).origin;
    const el = document.createElement('iframe');
    frame = el;
    el.src = assetBase + 'ai-frame.html';
    el.tabIndex = -1;
    el.setAttribute('aria-hidden', 'true');
    // Kept as an invisible 1x1 pixel on screen rather than display:none: browsers deprioritise hidden
    // frames from another origin, which made the helper about 3x slower in testing.
    el.style.cssText = 'position:fixed !important;right:0 !important;bottom:0 !important;width:1px !important;height:1px !important;opacity:0 !important;border:0 !important;pointer-events:none !important;z-index:-1 !important';
    const timer = setTimeout(() => reject(new Error("CamStudio's helper frame did not start (the site may block it)")), START_TIMEOUT_MS);
    const hello = (e: MessageEvent) => {
      if (e.source !== el.contentWindow || e.origin !== origin || e.data?.type !== 'hello') return;
      window.removeEventListener('message', hello);
      clearTimeout(timer);
      resolve();
    };
    window.addEventListener('message', hello);
    window.addEventListener('message', onMessage);
    (document.body ?? document.documentElement).appendChild(el);
  }));
}

/** Loads one model in the helper frame. Resolves with what was loaded, rejects if it can't be. */
export async function loadInFrame(assetBase: string, kind: AiKind,
  onResult: (r: AiResult) => void, onError: (e: Error) => void): Promise<{ delegate: string; model: string }> {
  await start(assetBase);
  listeners.set(kind, { onResult, onError });
  return new Promise((resolve, reject) => {
    loads.set(kind, { resolve, reject });
    frame!.contentWindow!.postMessage({ camstudioAi: 1, type: 'load', kind }, origin);
  });
}

/**
 * Sends a copy of `source` to the helper frame. Skipped (returns false) while the helper already has
 * IN_FLIGHT frames of this kind to work on, so frames never pile up.
 */
export function sendToFrame(kind: AiKind, source: HTMLCanvasElement, t: number, extra: { hands?: number } = {}): boolean {
  const win = frame?.contentWindow;
  if (!win) return false;
  const now = performance.now();
  let pending = inFlight.get(kind);
  if (!pending) inFlight.set(kind, (pending = []));
  while (pending.length && now - pending[0] > STALE_MS) pending.shift(); // never answered: give up on it
  if (pending.length >= IN_FLIGHT) return false;

  const { width: w, height: h } = source;
  let stage = staging.get(kind);
  if (!stage || stage.width !== w || stage.height !== h) staging.set(kind, (stage = new OffscreenCanvas(w, h)));
  stage.getContext('2d')!.drawImage(source, 0, 0);
  const bitmap = stage.transferToImageBitmap(); // a snapshot of this exact frame, handed over without copying again
  pending.push(now);
  win.postMessage({ camstudioAi: 1, type: 'run', kind, t, w, h, ...extra, frame: bitmap }, origin, [bitmap]);
  return true;
}
