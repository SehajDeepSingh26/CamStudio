// One-time setup (runs automatically after `npm install`): copies MediaPipe's WebAssembly files
// into public/wasm and downloads the person-segmentation model into public/models.
import { cp, mkdir, writeFile, access } from 'node:fs/promises';

const MODELS = [
  ['public/models/selfie_segmenter.tflite',
   'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite'],
  ['public/models/selfie_segmenter_landscape.tflite',
   'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter_landscape/float16/latest/selfie_segmenter_landscape.tflite'],
  ['public/models/hand_landmarker.task',
   'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task'],
];

try {
  await cp('node_modules/@mediapipe/tasks-vision/wasm', 'public/wasm', { recursive: true });
  console.log('[setup] Copied MediaPipe wasm files.');
} catch (e) {
  console.warn('[setup] Could not copy wasm files:', e.message);
}

await mkdir('public/models', { recursive: true });
for (const [path, url] of MODELS) {
  try {
    await access(path);
    console.log(`[setup] ${path} already present.`);
  } catch {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      await writeFile(path, Buffer.from(await res.arrayBuffer()));
      console.log(`[setup] Downloaded ${path}.`);
    } catch (e) {
      console.warn(`[setup] Download failed for ${path} (${e.message}).\n  Download it manually from:\n  ${url}\n  and save it as ${path}`);
    }
  }
}
