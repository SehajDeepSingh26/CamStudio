/**
 * The MediaPipe models CamStudio uses, shared by the page (inject) and by the helper frame that runs
 * them on sites which block them in the page (see src/ai-frame). Keeping one copy means both places
 * always load exactly the same models with the same options.
 */

/**
 * Person model. Call cameras are 16:9, so the model made for that shape (input 256x144) comes first;
 * the square model squashes a 16:9 frame, which made faces close to the camera come out patchy.
 * The square model stays as a fallback in case the landscape file is missing.
 */
export const PERSON_MODEL_FILES = ['models/selfie_segmenter_landscape.tflite', 'models/selfie_segmenter.tflite'];

export const HAND_MODEL_FILE = 'models/hand_landmarker.task';

export const HAND_OPTIONS = {
  runningMode: 'VIDEO',
  numHands: 1,
  minHandDetectionConfidence: 0.4,
  minHandPresenceConfidence: 0.4,
  minTrackingConfidence: 0.4,
} as const;

/** The first person model file that is actually there. */
export async function pickPersonModel(assetBase: string): Promise<string> {
  for (const file of PERSON_MODEL_FILES) {
    try {
      if ((await fetch(assetBase + file)).ok) return assetBase + file;
    } catch { /* try the next one */ }
  }
  return assetBase + PERSON_MODEL_FILES[PERSON_MODEL_FILES.length - 1];
}
