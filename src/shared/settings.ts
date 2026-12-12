/**
 * Single source of truth for every user setting: the type, the defaults, and load/save helpers.
 * The popup, hotkeys and page all communicate through these settings in chrome.storage.local,
 * so adding a new feature usually starts by adding a field here.
 */
export type BgMode = 'none' | 'blur' | 'image';
export type Layout = 'full' | 'bottom-left' | 'bottom-right';
export type PrivacyStyle = 'blur' | 'black';
export type ScreenLayout = 'none' | 'bottom-left' | 'bottom-right';
export type SnapStyle = 'dust' | 'fade';

/** How long a captured background stays in the page's memory. */
export const BACKGROUND_TTL_MS = 10 * 60 * 1000;
/** Seconds between clicking "Capture background" and the frame being taken (time to step away). */
export const CAPTURE_DELAY_S = 3;

export interface Settings {
  enabled: boolean;          // master switch
  mirror: boolean;           // flip the picture horizontally
  bgMode: BgMode;            // none | blurred background | custom image
  blurPx: number;            // blur strength (px at 720p)
  bgImage: string | null;    // data URL of the chosen background image
  layout: Layout;            // full frame, or a tile in the bottom-left / bottom-right corner
  tileScale: number;         // tile size as a fraction of the frame (0.25 to 0.7)
  freezeCamera: boolean;     // hold the last camera frame
  privacy: boolean;          // panic privacy is active
  privacyStyle: PrivacyStyle;
  screenFreeze: boolean;         // hold the last frame of your shared screen (camera tile stays live)
  screenLayout: ScreenLayout;    // show your camera cutout on top of the shared screen
  screenTileScale: number;       // camera tile width as a fraction of the screen (0.15 to 0.5)
  privacyCoversScreen: boolean;  // panic privacy also blacks out the shared screen
  screenInCamera: boolean;       // your camera feed shows a screen, with you as a corner tile
  showPreview: boolean;          // show a small preview of what your camera sends, on the call tab
  gestureSnap: boolean;          // a finger snap toggles vanish / return
  snapHidden: boolean;           // your camera feed is currently "snapped away"
  snapStyle: SnapStyle;          // how you disappear: crumble into dust, or a plain fade
  awayMuteMic: boolean;          // Away Mode: your mic is silent while you are vanished
  reactionsOn: Record<string, boolean>; // which reactions (by id, from reactions.json) are switched on
}

export const DEFAULT_SETTINGS: Settings = {
  enabled: true,
  mirror: false,
  bgMode: 'none',
  blurPx: 14,
  bgImage: null,
  layout: 'full',
  tileScale: 0.45,
  freezeCamera: false,
  privacy: false,
  privacyStyle: 'blur',
  screenFreeze: false,
  screenLayout: 'none',
  screenTileScale: 0.28,
  privacyCoversScreen: true,
  screenInCamera: false,
  showPreview: false,
  gestureSnap: false,
  snapHidden: false,
  snapStyle: 'dust',
  awayMuteMic: true,
  reactionsOn: {},                     // every reaction starts switched off
};

export const STORAGE_KEY = 'camstudio.settings';

export async function loadSettings(): Promise<Settings> {
  const data = await chrome.storage.local.get(STORAGE_KEY);
  return { ...DEFAULT_SETTINGS, ...(data[STORAGE_KEY] ?? {}) };
}

export async function saveSettings(settings: Settings): Promise<void> {
  await chrome.storage.local.set({ [STORAGE_KEY]: settings });
}

export async function patchSettings(patch: Partial<Settings>): Promise<Settings> {
  const next = { ...(await loadSettings()), ...patch };
  await saveSettings(next);
  return next;
}
