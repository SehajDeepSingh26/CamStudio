/**
 * Entry point that runs inside every web page. It replaces getUserMedia (camera) and
 * getDisplayMedia (screen share) so any site receives the processed streams instead. It also lets
 * you pick a screen (via a button the extension shows on the page) to display inside your camera
 * feed. If anything goes wrong it falls back to the untouched stream, so it can never break a call.
 *
 * Rule: cosmetic extras (preview tile, status reports) run through `safely()` and are never placed
 * where a failure could change which stream the site receives.
 */
import { CAPTURE_DELAY_S, DEFAULT_SETTINGS, type Settings } from '../shared/settings';
import { backgroundStore } from './background-capture';
import { SnapDetector } from './gesture';
import { micGuard } from './mic-guard';
import { Pipeline } from './pipeline';
import { PreviewOverlay } from './preview';
import { Reactions } from './reactions';
import { cameraPersonLayer, cameras, screens } from './registry';
import { ScreenPipeline } from './screen-pipeline';
import { screenSource } from './screen-source';
import { Segmenter } from './segmenter';
import { setAssetBase } from './trusted-urls';

const INSTALLED = Symbol.for('camstudio.installed');

function install(): void {
  let settings: Settings = { ...DEFAULT_SETTINGS };
  let assetBase = '';
  let owner = ''; // id of the extension copy whose messages we obey
  let markReady!: () => void;
  const settingsReady = new Promise<void>((r) => (markReady = r));
  const whenSettingsReady = () => Promise.race([settingsReady, new Promise((r) => setTimeout(r, 800))]);

  const segmenter = new Segmenter();
  const gestures = new SnapDetector();
  const reactions = new Reactions(() => settings, () => assetBase);
  gestures.onHand = (lm, w, h, t, second) => reactions.onHand(lm, w, h, t, second);
  const preview = new PreviewOverlay();
  const originalGetUserMedia = MediaDevices.prototype.getUserMedia;
  const originalGetDisplayMedia = MediaDevices.prototype.getDisplayMedia;

  let captureCountdown = 0;                       // seconds left before the background is saved
  let captureTimer: number | undefined;

  /** Runs a cosmetic action. Whatever happens inside, it can never affect the camera or the call. */
  const safely = (label: string, fn: () => void) => {
    try { fn(); } catch (err) { console.warn(`[CamStudio] ${label} failed:`, err); }
  };
  const post = (type: string, extra: object = {}) =>
    window.postMessage({ source: 'camstudio-page', type, ...extra }, '*');

  /** Tells the bridge what is running here so it can show the right prompt on the page. */
  const postState = () => safely('status report', () =>
    post('state', {
      camera: cameras.size > 0,
      sharing: screens.size > 0,  // the site is sharing a screen from this page
      screen: screenSource.active,
      countdown: captureCountdown,
      capturedAt: backgroundStore.capturedAt,
    }));
  /** Shows or hides the on-page preview of what the newest camera pipeline is sending. */
  const syncPreview = () => safely('preview', () =>
    preview.update(settings.showPreview, [...cameras].pop()?.output ?? null));

  const cancelCapture = () => {
    window.clearInterval(captureTimer);
    captureTimer = undefined;
    captureCountdown = 0;
  };
  /**
   * Away Mode: your mic is silent while you are vanished, if that option is on. Only on a page where
   * your camera runs (the call), so vanishing never silences some other tab that uses the mic.
   */
  const syncMic = () => safely('mic mute', () => {
    micGuard.setMuted(settings.enabled && settings.snapHidden && settings.awayMuteMic && cameras.size > 0);
    postState();
  });

  /** Called whenever a camera starts or stops on this page. */
  const camerasChanged = () => {
    if (cameras.size === 0) { cancelCapture(); backgroundStore.clear(); } // never keep your room after the camera stops
    syncMic(); // also reports state
    syncPreview();
  };

  backgroundStore.onChange = postState;
  preview.onClose = () => post('preview-closed');

  /** Counts down so you can step out of frame, then saves one clean picture of the room. */
  function startCapture(): void {
    if (cameras.size === 0 || captureTimer !== undefined) return;
    captureCountdown = CAPTURE_DELAY_S;
    postState();
    captureTimer = window.setInterval(() => {
      captureCountdown--;
      if (captureCountdown > 0) { postState(); return; }
      cancelCapture();
      const cam = [...cameras].pop();
      if (!cam || !cam.captureBackground()) console.warn('[CamStudio] Background capture failed: no camera picture yet');
      postState();
    }, 1000);
  }

  // Messages from the bridge (content/bridge.ts).
  window.addEventListener('message', (e) => {
    if (e.source !== window || e.data?.source !== 'camstudio') return;
    if (!owner) owner = e.data.ext ?? '';
    if ((e.data.ext ?? '') !== owner) return; // ignore a second copy of the extension
    switch (e.data.type) {
      case 'init': settings = e.data.settings; assetBase = e.data.assetBase; setAssetBase(assetBase); markReady(); syncPreview(); syncMic(); break;
      case 'settings':
        settings = e.data.settings;
        if (!settings.screenInCamera) screenSource.detach(); // switched off: release the screen
        syncPreview();
        syncMic();
        break;
      case 'snapshot': cameras.forEach((p) => p.snapshot()); break;
      case 'pick-screen': pickScreenForCamera(); break;
      case 'capture-bg': startCapture(); break;
    }
  });

  screenSource.onChange = postState;
  screenSource.onEnded = () => post('screen-ended');

  /**
   * Opens Chrome's normal screen picker. This only works right after the user clicked something on
   * the page, which is why the click comes from the on-page "Choose screen" button.
   */
  async function pickScreenForCamera(): Promise<void> {
    try {
      const stream = await originalGetDisplayMedia.call(navigator.mediaDevices, { video: true, audio: false });
      await screenSource.attach(stream);
    } catch (err) {
      console.warn('[CamStudio] Screen was not added to the camera:', err); // e.g. user cancelled
    }
  }

  /**
   * A snap was recognised: flip the state here and now (so the animation starts on the very next
   * frame), and tell the bridge the exact new value to save. Saving a value rather than "toggle"
   * means a delayed or repeated message can never flip it back.
   */
  const onSnap = (hidden: boolean) => {
    settings = { ...settings, snapHidden: hidden };
    syncMic(); // mute / unmute together with the vanish, not after the round trip
    post('snap', { hidden });
  };

  // Camera
  MediaDevices.prototype.getUserMedia = async function (constraints?: MediaStreamConstraints) {
    const stream = await originalGetUserMedia.call(this, constraints);
    if (stream.getAudioTracks().length) {
      micGuard.guard(stream); // never throws; the mic works as normal unless you vanish
      await whenSettingsReady();
      syncMic();
    }
    if (!constraints?.video || stream.getVideoTracks().length === 0) return stream; // audio-only: no video work

    let pipeline: Pipeline | null = null;
    try {
      await whenSettingsReady();
      pipeline = new Pipeline(stream, () => settings, segmenter, () => assetBase, gestures, onSnap, reactions);
      await pipeline.start();
      const started = pipeline;
      cameras.add(started);
      started.onStop = () => { cameras.delete(started); camerasChanged(); };
      camerasChanged(); // cosmetic; cannot throw
      return started.output;
    } catch (err) {
      console.warn('[CamStudio] Falling back to the original camera:', err);
      if (pipeline) { cameras.delete(pipeline); pipeline.abandon(); } // no zombie pipeline left running
      return stream;
    }
  };

  // Screen share
  MediaDevices.prototype.getDisplayMedia = async function (constraints?: DisplayMediaStreamOptions) {
    const stream = await originalGetDisplayMedia.call(this, constraints);
    if (stream.getVideoTracks().length === 0) return stream;

    let pipeline: ScreenPipeline | null = null;
    try {
      await whenSettingsReady();
      pipeline = new ScreenPipeline(stream, () => settings, cameraPersonLayer);
      await pipeline.start();
      const started = pipeline;
      screens.add(started);
      started.onStop = () => { screens.delete(started); postState(); };
      postState(); // cosmetic; cannot throw
      return started.output;
    } catch (err) {
      console.warn('[CamStudio] Falling back to the original screen share:', err);
      if (pipeline) { screens.delete(pipeline); pipeline.abandon(); }
      return stream;
    }
  };
}

// Never wrap the camera twice (e.g. two copies of the extension installed): double processing
// causes lag and ghosting.
const proto = MediaDevices.prototype as unknown as Record<symbol, boolean>;
if (proto[INSTALLED]) {
  console.warn('[CamStudio] Another copy of CamStudio is already active on this page, so this one stays idle. ' +
    'Remove duplicates in chrome://extensions.');
} else {
  proto[INSTALLED] = true;
  install();
}
