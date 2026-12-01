/**
 * A small draggable preview tile on the call page, fed by the very stream the site receives, so it
 * shows every effect (mirror, background, layout, screen in camera, freeze, privacy). It is page UI
 * only, never part of the video. "Float" pops it out as always-on-top Picture-in-Picture; "x" closes it.
 *
 * Built only with createElement/textContent/CSSOM: many sites (Meet included) enforce Trusted Types,
 * which blocks innerHTML in page scripts. Never use innerHTML here.
 */
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, css: string): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  node.style.cssText = css;
  return node;
};

const BUTTON_CSS = 'font:inherit;color:#e9ebf0;background:#252932;border:1px solid #3a3d45;border-radius:6px;padding:3px 8px;cursor:pointer';

export class PreviewOverlay {
  /** Called when the user closes the tile with its x button. */
  onClose: () => void = () => {};

  private host: HTMLElement | null = null;
  private video: HTMLVideoElement | null = null;

  /** Shows the tile for `stream`, or removes it when it shouldn't be visible. */
  update(show: boolean, stream: MediaStream | null): void {
    if (!show || !stream) { this.remove(); return; }
    if (!this.host) this.build();
    const v = this.video!;
    if (v.srcObject !== stream) { v.srcObject = stream; v.play().catch(() => {}); }
  }

  private remove(): void {
    this.host?.remove();
    this.host = null;
    this.video = null;
  }

  private button(label: string, tip: string): HTMLButtonElement {
    const b = el('button', BUTTON_CSS);
    b.textContent = label;
    b.title = tip;
    b.setAttribute('aria-label', tip);
    return b;
  }

  private build(): void {
    const host = el('div', 'all:initial;position:fixed;right:16px;bottom:16px;z-index:2147483646');
    const root = host.attachShadow({ mode: 'closed' });

    const box = el('div', 'width:260px;background:#0f1115;border:1px solid #3a3d45;border-radius:10px;overflow:hidden;' +
      'box-shadow:0 6px 24px rgba(0,0,0,.5);font:600 11px system-ui,sans-serif;color:#e9ebf0');
    const bar = el('div', 'display:flex;align-items:center;gap:6px;padding:5px 6px 5px 10px;cursor:grab;user-select:none;touch-action:none');
    const title = el('span', 'flex:1;color:#aeb4c0');
    title.textContent = 'Preview: what others see';
    const floatBtn = this.button('Float', 'Float on top of all windows');
    const closeBtn = this.button('x', 'Close preview');
    const video = el('video', 'display:block;width:100%;aspect-ratio:16/9;object-fit:contain;background:#000');
    video.autoplay = true;
    video.muted = true;
    video.playsInline = true;

    bar.append(title, floatBtn, closeBtn);
    box.append(bar, video);
    root.append(box);

    closeBtn.addEventListener('click', () => { this.remove(); this.onClose(); });
    floatBtn.addEventListener('click', async () => {
      try {
        if (document.pictureInPictureElement) await document.exitPictureInPicture();
        else await video.requestPictureInPicture();
      } catch (err) {
        console.warn('[CamStudio] Picture-in-Picture could not start:', err);
      }
    });
    this.makeDraggable(bar, host);

    this.video = video;
    this.host = host;
    (document.documentElement ?? document).appendChild(host);
  }

  /** Drag the tile by its title bar. */
  private makeDraggable(handle: HTMLElement, host: HTMLElement): void {
    handle.addEventListener('pointerdown', (e) => {
      if ((e.target as HTMLElement).tagName === 'BUTTON') return;
      const rect = host.getBoundingClientRect();
      const dx = e.clientX - rect.left, dy = e.clientY - rect.top;
      handle.setPointerCapture(e.pointerId);
      const move = (m: PointerEvent) => {
        const x = Math.min(Math.max(0, m.clientX - dx), window.innerWidth - 80);
        const y = Math.min(Math.max(0, m.clientY - dy), window.innerHeight - 40);
        host.style.left = `${x}px`; host.style.top = `${y}px`;
        host.style.right = 'auto'; host.style.bottom = 'auto';
      };
      const up = () => { handle.removeEventListener('pointermove', move); handle.removeEventListener('pointerup', up); };
      handle.addEventListener('pointermove', move);
      handle.addEventListener('pointerup', up);
    });
  }
}
