/**
 * Runs in the extension's isolated world on every page. The page script can't use extension APIs,
 * so this relays settings, snapshot and capture requests to it via window.postMessage, learns from
 * it what is running on the page (camera / screen in camera / background capture), relays the
 * on-page "Choose screen" click and "preview closed", saves snap toggles, and keeps the status
 * badge up to date. It goes quiet if the extension is reloaded underneath it (no "context
 * invalidated" errors).
 */
import { DEFAULT_SETTINGS, loadSettings, patchSettings, STORAGE_KEY, type Settings } from '../shared/settings';
import { CAPTURED_FLASH_MS, updateBadge, type PageState } from './badge';

let current: Settings = { ...DEFAULT_SETTINGS };
let pageState: PageState = { camera: false, sharing: false, micMuted: false, screen: false, countdown: 0, capturedAt: null };

/** False once the extension has been reloaded or updated while this page stayed open. */
const alive = () => !!chrome.runtime?.id;
const send = (type: string, extra: object = {}) =>
  window.postMessage({ source: 'camstudio', ext: chrome.runtime.id, type, ...extra }, '*');
const patch = (p: Partial<Settings>) => { if (alive()) patchSettings(p).catch(() => {}); };
const refreshBadge = () => updateBadge(current, pageState, () => send('pick-screen'));
/** The page decided (from a snap) whether you should now be hidden; save exactly that. */
const saveSnap = (snapHidden: boolean) => {
  console.info('[CamStudio] Snap received; saving camera state', { snapHidden });
  patchSettings({ snapHidden }).then(() => {
    console.info(`[CamStudio] Snap done; camera is now ${snapHidden ? 'hidden' : 'visible'}`);
  }).catch((err) => {
    console.warn('[CamStudio] Snap toggle could not be saved:', err);
  });
};

loadSettings().then((settings) => {
  if (!alive()) return;
  current = settings;
  send('init', { settings, assetBase: chrome.runtime.getURL('') });
  refreshBadge();
}).catch(() => {});

chrome.storage.onChanged.addListener((changes, area) => {
  if (!alive() || area !== 'local' || !changes[STORAGE_KEY]) return;
  current = changes[STORAGE_KEY].newValue as Settings;
  send('settings', { settings: current });
  refreshBadge();
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!alive()) return;
  if (msg?.type === 'snapshot') send('snapshot');
  else if (msg?.type === 'capture-bg') { if (pageState.camera) send('capture-bg'); }
  else if (msg?.type === 'capture-status' && pageState.camera) {
    // Only the frame that actually has the camera answers, so the popup hears the right one.
    sendResponse({ countdown: pageState.countdown, capturedAt: pageState.capturedAt });
  }
});

// Reports coming back from the page script.
window.addEventListener('message', (e) => {
  if (!alive() || e.source !== window || e.data?.source !== 'camstudio-page') return;
  if (e.data.type === 'snap') {
    saveSnap(!!e.data.hidden);
  } else if (e.data.type === 'state') {
    const before = pageState.capturedAt;
    pageState = {
      camera: !!e.data.camera,
      sharing: !!e.data.sharing,
      micMuted: !!e.data.micMuted,
      screen: !!e.data.screen,
      countdown: Number(e.data.countdown) || 0,
      capturedAt: typeof e.data.capturedAt === 'number' ? e.data.capturedAt : null,
    };
    if (pageState.capturedAt && pageState.capturedAt !== before) setTimeout(refreshBadge, CAPTURED_FLASH_MS + 100);
    refreshBadge();
  } else if (e.data.type === 'screen-ended') {
    patch({ screenInCamera: false });
  } else if (e.data.type === 'preview-closed') {
    patch({ showPreview: false });
  }
});
