/**
 * The settings panel. Every control reads from and writes to the shared settings, so the popup,
 * the hotkeys and the page always agree. Also resizes uploaded background images before saving,
 * and drives the "Capture background" button (the picture itself lives in the call tab's memory).
 */
import type { ReactionsFile } from '../shared/reactions';
import { BACKGROUND_TTL_MS, loadSettings, saveSettings, STORAGE_KEY, type Settings } from '../shared/settings';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
let s: Settings;

async function update(patch: Partial<Settings>): Promise<void> {
  s = { ...s, ...patch };
  render();
  await saveSettings(s);
}

function render(): void {
  $<HTMLInputElement>('enabled').checked = s.enabled;
  $<HTMLInputElement>('mirror').checked = s.mirror;
  $<HTMLInputElement>('blurPx').value = String(s.blurPx);
  $<HTMLInputElement>('tileScale').value = String(Math.round(s.tileScale * 100));
  $('privacy').setAttribute('aria-pressed', String(s.privacy));
  $('freeze').setAttribute('aria-pressed', String(s.freezeCamera));
  $('freezeScreen').setAttribute('aria-pressed', String(s.screenFreeze));
  $('preview').setAttribute('aria-pressed', String(s.showPreview));
  $('vanish').setAttribute('aria-pressed', String(s.snapHidden));
  $('vanish').textContent = s.snapHidden ? 'Return' : 'Vanish now';
  $<HTMLInputElement>('gestureSnap').checked = s.gestureSnap;
  $<HTMLInputElement>('awayMuteMic').checked = s.awayMuteMic;
  $<HTMLInputElement>('screenTileScale').value = String(Math.round(s.screenTileScale * 100));
  $<HTMLInputElement>('privacyCoversScreen').checked = s.privacyCoversScreen;
  $<HTMLInputElement>('screenInCamera').checked = s.screenInCamera;

  document.querySelectorAll<HTMLElement>('.seg').forEach((seg) => {
    const current = String(s[seg.dataset.key as keyof Settings]);
    seg.querySelectorAll('button').forEach((b) =>
      b.setAttribute('aria-pressed', String(b.dataset.value === current)));
  });

  $('blurRow').hidden = s.bgMode !== 'blur';
  $('imageRow').hidden = s.bgMode !== 'image';
  $('scaleRow').hidden = s.layout === 'full';
  $('screenScaleRow').hidden = s.screenLayout === 'none';
  document.querySelectorAll<HTMLInputElement>('input[data-reaction]').forEach((box) =>
    (box.checked = !!s.reactionsOn?.[box.dataset.reaction!]));
  const thumb = $<HTMLImageElement>('bgThumb');
  thumb.hidden = !s.bgImage;
  if (s.bgImage) thumb.src = s.bgImage;
}

/** Shrinks the picked image to max 1280px wide JPEG so it fits comfortably in storage. */
function shrinkImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, 1280 / img.width);
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * scale);
      c.height = Math.round(img.height * scale);
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
      resolve(c.toDataURL('image/jpeg', 0.85));
      URL.revokeObjectURL(img.src);
    };
    img.onerror = reject;
    img.src = URL.createObjectURL(file);
  });
}

// --- reactions ------------------------------------------------------------------------------

/** Lists the reactions bundled at build time (reactions/reactions.json), each with a switch. */
async function renderReactions(): Promise<void> {
  let list: ReactionsFile['reactions'] = [];
  try {
    list = ((await (await fetch('reactions/reactions.json')).json()) as ReactionsFile).reactions ?? [];
  } catch { /* none bundled */ }
  const box = $('reactionList');
  box.replaceChildren(...list.map((r) => {
    const row = document.createElement('label');
    row.className = 'row';
    const name = document.createElement('span');
    name.className = 'reaction-name';
    const hint = document.createElement('small');
    hint.textContent = r.then ? `${r.gestureLabel}, then ${r.then.gestureLabel}` : r.gestureLabel;
    hint.title = hint.textContent;
    name.append(r.name, hint);
    const sw = document.createElement('span');
    sw.className = 'switch';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.dataset.reaction = r.id;
    input.checked = !!s.reactionsOn?.[r.id];
    input.onchange = () => {
      const on = { ...s.reactionsOn, [r.id]: input.checked };
      // Reactions that share a gesture can't both be on: switching one on switches the others off.
      if (input.checked) for (const o of list) if (o.id !== r.id && JSON.stringify(o.rule) === JSON.stringify(r.rule)) on[o.id] = false;
      update({ reactionsOn: on });
    };
    sw.append(input, document.createElement('span'));
    row.append(name, sw);
    return row;
  }));
  $('reactionHint').textContent = list.length
    ? 'Hold the gesture for a moment. Add your own in reactions/reactions.json.'
    : 'No reactions yet. Add your own in reactions/reactions.json.';
}

// --- capture background ---------------------------------------------------------------------

interface CaptureStatus { countdown: number; capturedAt: number | null }

const activeTabId = async (): Promise<number | undefined> =>
  (await chrome.tabs.query({ active: true, currentWindow: true }))[0]?.id;

/** Asks the call tab what it is doing; null if no camera is running there. */
async function captureStatus(): Promise<CaptureStatus | null> {
  try {
    const id = await activeTabId();
    if (id === undefined) return null;
    return (await chrome.tabs.sendMessage(id, { type: 'capture-status' })) ?? null;
  } catch {
    return null;
  }
}

async function renderCapture(): Promise<void> {
  const btn = $<HTMLButtonElement>('captureBg');
  const note = $('captureNote');
  const st = await captureStatus();
  if (!st) {
    btn.disabled = true;
    btn.textContent = 'Capture background';
    note.textContent = 'Needs your camera running on this tab.';
    return;
  }
  const left = st.capturedAt ? st.capturedAt + BACKGROUND_TTL_MS - Date.now() : 0;
  btn.disabled = st.countdown > 0;
  btn.textContent = st.countdown > 0 ? `Capturing in ${st.countdown}…` : 'Capture background';
  note.textContent = st.countdown > 0
    ? 'Step out of frame and hold still.'
    : left > 0
      ? `Background saved in memory (about ${Math.ceil(left / 60000)} min left). Vanish uses it.`
      : 'Click, step out of frame, and hold still for 3 seconds.';
}

/**
 * Shows the shortcut the browser really assigned to each button. It can differ from the default:
 * people can change shortcuts, and the browser leaves one unset if another extension already uses it.
 */
async function renderShortcuts(): Promise<void> {
  const keys = new Map((await chrome.commands.getAll()).map((c) => [c.name, c.shortcut]));
  document.querySelectorAll<HTMLElement>('small[data-command]').forEach((el) => {
    const key = keys.get(el.dataset.command!);
    el.textContent = key || 'No shortcut';
    el.title = key ? '' : 'Set one at chrome://extensions/shortcuts';
  });
}

async function init(): Promise<void> {
  s = await loadSettings();
  render();
  renderShortcuts().catch(() => {}); // the default labels in popup.html stay if this fails
  renderReactions().catch(() => {});

  $<HTMLInputElement>('enabled').onchange = (e) => update({ enabled: (e.target as HTMLInputElement).checked });
  $<HTMLInputElement>('mirror').onchange = (e) => update({ mirror: (e.target as HTMLInputElement).checked });
  $<HTMLInputElement>('blurPx').oninput = (e) => update({ blurPx: Number((e.target as HTMLInputElement).value) });
  $<HTMLInputElement>('tileScale').oninput = (e) => update({ tileScale: Number((e.target as HTMLInputElement).value) / 100 });
  $('privacy').onclick = () => update({ privacy: !s.privacy });
  $('freeze').onclick = () => update({ freezeCamera: !s.freezeCamera });
  $('freezeScreen').onclick = () => update({ screenFreeze: !s.screenFreeze });
  $<HTMLInputElement>('screenTileScale').oninput = (e) => update({ screenTileScale: Number((e.target as HTMLInputElement).value) / 100 });
  $<HTMLInputElement>('privacyCoversScreen').onchange = (e) => update({ privacyCoversScreen: (e.target as HTMLInputElement).checked });
  $<HTMLInputElement>('screenInCamera').onchange = (e) => update({ screenInCamera: (e.target as HTMLInputElement).checked });
  $('preview').onclick = () => update({ showPreview: !s.showPreview });
  $('vanish').onclick = () => update({ snapHidden: !s.snapHidden });
  $<HTMLInputElement>('gestureSnap').onchange = (e) => update({ gestureSnap: (e.target as HTMLInputElement).checked });
  $<HTMLInputElement>('awayMuteMic').onchange = (e) => update({ awayMuteMic: (e.target as HTMLInputElement).checked });
  $('snapshot').onclick = async () => {
    const id = await activeTabId();
    if (id !== undefined) chrome.tabs.sendMessage(id, { type: 'snapshot' }).catch(() => {});
  };
  $('captureBg').onclick = async () => {
    const id = await activeTabId();
    if (id !== undefined) chrome.tabs.sendMessage(id, { type: 'capture-bg' }).catch(() => {});
    setTimeout(renderCapture, 250);
  };

  document.querySelectorAll<HTMLElement>('.seg').forEach((seg) =>
    seg.querySelectorAll('button').forEach((b) =>
      (b.onclick = () => update({ [seg.dataset.key!]: b.dataset.value } as Partial<Settings>))));

  $<HTMLInputElement>('bgFile').onchange = async (e) => {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (file) await update({ bgImage: await shrinkImage(file), bgMode: 'image' });
  };

  // Keep the popup in sync when a hotkey changes something while it's open.
  chrome.storage.onChanged.addListener((changes) => {
    if (changes[STORAGE_KEY]) { s = changes[STORAGE_KEY].newValue as Settings; render(); }
  });

  renderCapture();
  setInterval(renderCapture, 700);
}

init();
