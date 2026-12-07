/**
 * Small helpers shared by the camera and screen pipelines: a hidden video player for a stream,
 * a frame timer that keeps running in background tabs, and the glue that makes the fake track
 * behave like a real one (stop() releases the real device, "ended" is announced to the site).
 */
import { trustedBlobUrl } from './trusted-urls';

export function createPlayer(stream: MediaStream): HTMLVideoElement {
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.srcObject = stream;
  return video;
}

/**
 * Calls `cb` about `fps` times per second. It is driven by a Web Worker because Chrome pauses
 * animation frames and throttles timers in background tabs (exactly where a call tab sits while
 * you present). On Trusted Types sites (Meet) the worker's address goes through our policy.
 * Falls back to setInterval if the page's security policy still blocks workers.
 */
export function startTicker(frame: () => void, fps = 30): { stop(): void } {
  const ms = Math.round(1000 / fps);
  const cb = () => { try { frame(); } catch (err) { console.warn('[CamStudio] frame error:', err); } };
  let worker: Worker | null = null;
  let url = '';
  let timer: number | undefined;
  let stopped = false;

  const fallback = () => {
    worker?.terminate(); worker = null;
    if (!stopped && timer === undefined) timer = window.setInterval(cb, ms);
  };

  try {
    url = URL.createObjectURL(new Blob([`setInterval(()=>postMessage(0),${ms})`], { type: 'text/javascript' }));
    worker = new Worker(trustedBlobUrl(url));
    worker.onmessage = () => { if (!stopped) cb(); };
    worker.onerror = fallback;
  } catch {
    fallback();
  }

  return {
    stop() {
      stopped = true;
      worker?.terminate();
      if (timer !== undefined) clearInterval(timer);
      if (url) URL.revokeObjectURL(url);
    },
  };
}

/**
 * Connects the generated track to the real source: calling stop() on it releases the real
 * camera/screen, and when the real source ends (e.g. "Stop sharing" in Chrome's bar) the site
 * gets the "ended" event it expects.
 */
export function linkLifecycle(source: MediaStreamTrack, out: MediaStreamTrack, destroy: () => void): void {
  const stopOut = out.stop.bind(out);
  out.stop = () => { stopOut(); destroy(); };
  source.addEventListener('ended', () => {
    stopOut();
    out.dispatchEvent(new Event('ended'));
    destroy();
  });
}
