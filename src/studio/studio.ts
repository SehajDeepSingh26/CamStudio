/**
 * The preview studio and the small self-view window (same page; "?mini=1" shows only the video).
 * It runs its own camera + screen pipelines using your live settings, so you can test mirror,
 * backgrounds, layouts, freeze, privacy and screen sharing without joining a call.
 * "Float on top" uses Picture-in-Picture so the self-view stays above all other windows.
 */
import { DEFAULT_SETTINGS, loadSettings, patchSettings, STORAGE_KEY, type Settings } from '../shared/settings';
import { SnapDetector } from '../inject/gesture';
import { Pipeline } from '../inject/pipeline';
import { Reactions } from '../inject/reactions';
import { cameraPersonLayer, cameras, screens } from '../inject/registry';
import { ScreenPipeline } from '../inject/screen-pipeline';
import { screenSource } from '../inject/screen-source';
import { Segmenter } from '../inject/segmenter';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const mini = new URLSearchParams(location.search).has('mini');
document.body.classList.toggle('mini', mini);

let settings: Settings = { ...DEFAULT_SETTINGS };
const segmenter = new Segmenter();
const gestures = new SnapDetector();
const assetBase = chrome.runtime.getURL('');
const reactions = new Reactions(() => settings, () => assetBase);
gestures.onHand = (lm, w, h, t) => reactions.onHand(lm, w, h, t);
let sharePipeline: ScreenPipeline | null = null;

/** Shows a message; errors stay visible for a while instead of being replaced by the live status line. */
const status = (msg: string, hold = false) => {
  $('status').textContent = msg;
  if (hold) {
    $('status').dataset.sticky = '1';
    setTimeout(() => delete $('status').dataset.sticky, 8000);
  }
};

// --- camera -----------------------------------------------------------------

async function startCamera(): Promise<void> {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { width: 1280, height: 720 }, audio: false });
    const cam = new Pipeline(stream, () => settings, segmenter, () => assetBase, gestures, () => {
      const snapHidden = !settings.snapHidden;
      console.info('[CamStudio] Snap toggle received in Studio; saving camera state', { snapHidden });
      patchSettings({ snapHidden }).then(() => {
        console.info(`[CamStudio] Snap done; camera is now ${snapHidden ? 'hidden' : 'visible'}`);
      }).catch((err) => {
        console.warn('[CamStudio] Snap toggle could not be saved:', err);
      });
    }, reactions);
    await cam.start();
    cameras.add(cam);
    cam.onStop = () => cameras.delete(cam);
    $<HTMLVideoElement>('selfView').srcObject = cam.output;
  } catch (err) {
    status('Could not start the camera. Allow camera access for this page, and make sure no other app is blocking it.', true);
    console.warn('[CamStudio] studio camera failed:', err);
  }
}

// --- screen share test (what a site would receive) -----------------------------

async function toggleShare(): Promise<void> {
  if (sharePipeline) { sharePipeline.output.getVideoTracks()[0].stop(); return; }
  try {
    const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
    const sp = new ScreenPipeline(stream, () => settings, cameraPersonLayer);
    await sp.start();
    screens.add(sp);
    sharePipeline = sp;
    sp.onStop = () => {
      screens.delete(sp);
      sharePipeline = null;
      $<HTMLVideoElement>('screenView').srcObject = null;
      $('screenTile').hidden = true;
      $('btnShare').textContent = 'Share screen (test)';
      $('btnShare').classList.remove('on');
    };
    $<HTMLVideoElement>('screenView').srcObject = sp.output;
    $('screenTile').hidden = false;
    $('btnShare').textContent = 'Stop sharing';
    $('btnShare').classList.add('on');
  } catch { /* user cancelled the picker */ }
}

// --- screen inside the camera picture ---------------------------------------------

async function toggleScreenInCamera(): Promise<void> {
  if (settings.screenInCamera) { await patchSettings({ screenInCamera: false }); return; }
  try {
    const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
    await screenSource.attach(stream);
    await patchSettings({
      screenInCamera: true,
      screenLayout: settings.screenLayout === 'none' ? 'bottom-right' : settings.screenLayout,
    });
  } catch { /* user cancelled the picker */ }
}

// --- floating / mini window -------------------------------------------------------

async function floatOnTop(): Promise<void> {
  const video = $<HTMLVideoElement>('selfView');
  try {
    if (document.pictureInPictureElement) await document.exitPictureInPicture();
    else await video.requestPictureInPicture();
  } catch {
    status('Picture-in-Picture could not start. Wait until your camera picture appears, then try again.', true);
  }
}

function openMiniWindow(): void {
  chrome.windows.create({ url: chrome.runtime.getURL('studio.html?mini=1'), type: 'popup', width: 380, height: 290 });
}

// --- wiring -------------------------------------------------------------------------

function refreshButtons(): void {
  $('btnScreenInCam').textContent = settings.screenInCamera ? 'Remove screen from camera' : 'Add screen to camera';
  $('btnScreenInCam').classList.toggle('on', settings.screenInCamera);
}

function segmenterLabel(): string {
  switch (segmenter.status) {
    case 'ready': return 'ready';
    case 'loading': return 'loading...';
    case 'failed': return 'unavailable (check that public/models/selfie_segmenter.tflite exists)';
    default: return 'starts when you pick a background, layout or screen tile';
  }
}

async function init(): Promise<void> {
  settings = await loadSettings();
  refreshButtons();

  chrome.storage.onChanged.addListener((changes) => {
    if (!changes[STORAGE_KEY]) return;
    settings = changes[STORAGE_KEY].newValue as Settings;
    if (!settings.screenInCamera) screenSource.detach();
    refreshButtons();
  });
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.type === 'snapshot') cameras.forEach((c) => c.snapshot());
  });
  screenSource.onEnded = () => { patchSettings({ screenInCamera: false }); };

  $('btnShare').onclick = toggleShare;
  $('btnScreenInCam').onclick = toggleScreenInCamera;
  $('btnFloat').onclick = floatOnTop;
  $('miniFloat').onclick = floatOnTop;
  $('btnMini').onclick = openMiniWindow;
  window.addEventListener('pagehide', () => { cameras.forEach((c) => c.destroy()); screens.forEach((s) => s.destroy()); screenSource.detach(); });

  setInterval(() => { if (!mini && !$('status').dataset.sticky) status(`Background effects: ${segmenterLabel()}`); }, 1000);
  await startCamera();
}

init();
