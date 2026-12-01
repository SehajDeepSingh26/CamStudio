/**
 * Keeps track of which camera and screen-share pipelines are alive on this page, so they can
 * find each other (the screen share borrows your camera cutout) and hotkeys can reach them.
 */
import type { Pipeline } from './pipeline';
import type { ScreenPipeline } from './screen-pipeline';

export const cameras = new Set<Pipeline>();
export const screens = new Set<ScreenPipeline>();

/** The newest camera's "you, cut out" layer, or null if there isn't one right now. */
export function cameraPersonLayer(): HTMLCanvasElement | null {
  for (const cam of [...cameras].reverse()) {
    const layer = cam.personLayer;
    if (layer) return layer;
  }
  return null;
}
