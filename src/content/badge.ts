/**
 * A small pill shown only to you (it's page UI, not part of the video), and only when you need to
 * act: while a background capture counts down ("step out of frame"), and when "screen in camera" is
 * waiting for you to choose a screen, in which case it carries the button that opens Chrome's picker.
 *
 * It never shows status such as privacy, freeze or vanish: on a shared screen that would give away
 * what you did. The popup shows the current state instead. While a screen is being shared (by the
 * site, or shown in your camera) even the countdown is hidden; only the "Choose screen" prompt
 * stays, because nothing else can open the picker.
 */
import type { Settings } from '../shared/settings';

export interface PageState {
  camera: boolean;
  sharing: boolean;           // the site is sharing a screen from this tab
  screen: boolean;
  countdown: number;          // seconds left before the background is captured (0 = not capturing)
  capturedAt: number | null;  // Date.now() of the saved background, or null
}

/** How long "Background captured" stays visible after a capture. */
export const CAPTURED_FLASH_MS = 2500;

interface BadgeParts { host: HTMLElement; text: HTMLElement; pick: HTMLButtonElement }
let badge: BadgeParts | null = null;

function ensureBadge(): BadgeParts {
  if (badge) return badge;
  const host = document.createElement('div');
  host.style.cssText = 'all:initial;position:fixed;top:12px;right:12px;z-index:2147483647;pointer-events:none';
  const root = host.attachShadow({ mode: 'closed' });
  root.innerHTML = `
    <style>
      .pill{pointer-events:auto;display:flex;align-items:center;gap:8px;font:600 12px system-ui,sans-serif;color:#fff;
        background:#1b1d22;border:1px solid #3a3d45;border-radius:999px;padding:6px 12px}
      .dot{width:8px;height:8px;border-radius:50%;background:#3f5bff;box-shadow:0 0 0 3px #3f5bff33}
      button{font:inherit;color:#fff;background:#3f5bff;border:0;border-radius:999px;padding:4px 10px;cursor:pointer}
      button:hover{background:#5873ff}
      [hidden]{display:none}
    </style>
    <div class="pill"><span class="dot" id="d"></span><span id="t"></span><button id="b" hidden>Choose screen</button></div>`;
  (document.documentElement ?? document).appendChild(host);
  badge = {
    host,
    text: root.getElementById('t')!,
    pick: root.getElementById('b') as HTMLButtonElement,
  };
  return badge;
}

export function updateBadge(s: Settings, state: PageState, onPick: () => void): void {
  if (window !== window.top) return; // one badge per tab
  const needsPick = s.enabled && s.screenInCamera && state.camera && !state.screen;
  const parts: string[] = [];
  if (needsPick) parts.push('Screen in camera:');
  if (!state.sharing && !state.screen) { // a screen on show could be seen by others: stay quiet
    if (state.countdown > 0) parts.push(`Capturing background in ${state.countdown}: step out of frame`);
    else if (state.capturedAt && Date.now() - state.capturedAt < CAPTURED_FLASH_MS) parts.push('Background captured');
  }
  showBadge(parts, needsPick, onPick);
}

/** Draws the pill with these messages, or removes it when there is nothing to say. */
function showBadge(parts: string[], needsPick: boolean, onPick: () => void): void {
  if (parts.length === 0) {
    badge?.host.remove();
    badge = null;
    return;
  }
  const b = ensureBadge();
  b.text.textContent = parts.join(' · ');
  b.pick.hidden = !needsPick;
  b.pick.onclick = onPick;
}
