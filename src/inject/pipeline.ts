/**
 * One Pipeline per camera stream. Each frame it decides what to show (live, frozen, or privacy
 * screen), asks the segmenter for a mask if needed, has the compositor paint it, and exposes the
 * result as a normal MediaStream that the website uses instead of the real camera.
 */
import type { Settings } from '../shared/settings';
import { backgroundStore } from './background-capture';
import { Compositor } from './compositor';
import { screens } from './registry';
import { screenSource } from './screen-source';
import type { SnapDetector } from './gesture';
import { SnapEffect } from './snap-effect';
import type { Reactions } from './reactions';
import type { Segmenter } from './segmenter';
import { createPlayer, linkLifecycle, startTicker } from './stream-utils';

export class Pipeline {
  readonly output: MediaStream;
  onStop: () => void = () => {};

  private video: HTMLVideoElement;
  private compositor = new Compositor();
  private ticker: { stop(): void } | null = null;
  private alive = true;
  private hasSnapshot = false;
  private snapEffect = new SnapEffect();
  private lastSnapMode = '';
  private lastSnapHidden: boolean | null = null;

  constructor(
    private source: MediaStream,
    private getSettings: () => Settings,
    private segmenter: Segmenter,
    private getAssetBase: () => string,
    private gestures: SnapDetector,
    private onSnap: (hidden: boolean) => void,
    private reactions: Reactions,
  ) {
    const canvasTrack = this.compositor.canvas.captureStream(30).getVideoTracks()[0];
    this.output = new MediaStream([canvasTrack, ...source.getAudioTracks()]);
    linkLifecycle(source.getVideoTracks()[0], canvasTrack, () => this.destroy());
    this.video = createPlayer(new MediaStream(source.getVideoTracks()));
  }

  /** Your cutout, for the screen share's camera tile. */
  get personLayer(): HTMLCanvasElement | null {
    return this.snapEffect.active ? null : this.compositor.personLayer;
  }

  async start(): Promise<void> {
    await this.video.play();
    this.compositor.resizeTo(this.video.videoWidth, this.video.videoHeight);
    this.render();  // paint a first frame so the stream never starts blank
    this.ticker = startTicker(() => this.render(), 30);
  }

  /** Saves the untouched camera picture as the "empty background" used when you vanish. */
  captureBackground(): boolean {
    return backgroundStore.save(this.video);
  }

  /** Saves the current output frame as a PNG download. */
  snapshot(): void {
    this.compositor.canvas.toBlob((blob) => {
      if (!blob) return;
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `camstudio-${new Date().toISOString().replace(/[:.]/g, '-')}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }, 'image/png');
  }

  /** Stops processing but leaves the real camera/screen running, so the original stream can still be used. */
  abandon(): void {
    if (!this.alive) return;
    this.alive = false;
    this.ticker?.stop();
    this.video.srcObject = null;
  }

  destroy(): void {
    if (!this.alive) return;
    this.alive = false;
    this.ticker?.stop();
    this.source.getTracks().forEach((t) => t.stop());
    this.video.srcObject = null;
    this.onStop();
  }

  // --- per-frame logic -----------------------------------------------------

  private render(): void {
    if (!this.alive) return;
    const s = this.getSettings();
    const v = this.video;
    const c = this.compositor;
    const fx = this.snapEffect;
    const now = performance.now();

    if (s.enabled) fx.update(s.snapHidden, now, s.snapStyle); else fx.reset();
    const hiding = s.enabled && fx.active;          // you are hidden, or still animating in/out

    const snapMode = !s.gestureSnap ? 'off' : s.enabled ? 'active' : 'blocked';
    if (snapMode !== this.lastSnapMode) {
      this.lastSnapMode = snapMode;
      console.info(snapMode === 'active'
        ? '[CamStudio] Snap tracking enabled; camera frames will be checked'
        : snapMode === 'blocked'
          ? '[CamStudio] Snap tracking is enabled in settings but blocked by the CamStudio master switch'
          : '[CamStudio] Snap tracking disabled in settings');
    }
    if (this.lastSnapHidden !== s.snapHidden) {
      this.lastSnapHidden = s.snapHidden;
      this.hasSnapshot = false;
    }
    c.resizeTo(v.videoWidth, v.videoHeight);
    c.setBackgroundImage(s.bgImage);
    const screen = s.enabled && s.screenInCamera ? screenSource.frame(s.screenFreeze) : null;
    if (!s.freezeCamera || screen) this.hasSnapshot = false;

    let drewLive = false;
    if (!s.enabled) {
      c.drawRaw(v);
    } else if (s.privacy && screen && !s.privacyCoversScreen) {
      c.drawLive(v, null, s, { screen, hidePerson: true }); // privacy hides only you; the screen stays
    } else if (s.privacy) {
      c.drawPrivacy(v, s);                       // privacy wins; the screen is hidden too
    } else if (s.freezeCamera && this.hasSnapshot && !screen) {
      c.drawFrozen();
    } else {
      drewLive = true;
      const forScreenShare = s.screenLayout !== 'none' && screens.size > 0;
      const behindYou = this.reactions.needsCutout;  // a reaction is playing behind you
      const ownNeed = screen
        ? s.screenLayout !== 'none'
        : s.bgMode !== 'none' || s.layout !== 'full' || hiding || behindYou;
      const holdPerson = !!screen && s.freezeCamera && c.personLayer !== null; // you freeze, screen stays live
      const gone = fx.settled && !screen;        // fully vanished: no need to cut you out at all
      const wantsCutout = (ownNeed || forScreenShare) && !holdPerson && !gone;
      if (wantsCutout) this.segmenter.ensureLoaded(this.getAssetBase());
      c.drawLive(v, wantsCutout ? this.segmenter.segment(v) : null, s, {
        screen,
        keepPerson: forScreenShare || behindYou,
        holdPerson,
        hidePerson: hiding,
        vanish: fx.progress,
        backdrop: backgroundStore.get(),
      });
      // A frozen camera must never freeze a half-vanished picture.
      if (s.freezeCamera && !screen && !hiding) { c.takeSnapshot(); this.hasSnapshot = true; }
    }

    if (!s.enabled) { this.gestures.reset(); this.reactions.setAllowed(false); return; }

    if (hiding && drewLive) fx.draw(c.personLayer, c.canvas, c.personBounds(s, !!screen));

    // Reactions only play over your live picture: not while vanished, frozen or private.
    const reactionsOk = drewLive && !hiding && !s.freezeCamera && !s.privacy;
    this.reactions.setAllowed(reactionsOk);
    const reactionsOn = reactionsOk && this.reactions.wanted(s);

    if (s.gestureSnap || reactionsOn) {
      this.gestures.ensureLoaded(this.getAssetBase());
      this.gestures.setHands(reactionsOn && this.reactions.needsTwoHands(s) ? 2 : 1); // pray / clap need both hands
      // snap while visible, peace sign while hidden; the hand is also passed on to reactions
      const hit = this.gestures.update(v, now, s.snapHidden, s.gestureSnap);
      if (hit) {
        console.info(`[CamStudio] ${hit === 'snap' ? 'Snap' : 'Peace sign'} recognized; ${hit === 'snap' ? 'vanishing' : 'returning'}`);
        this.onSnap(hit === 'snap');
      }
    } else {
      this.gestures.reset();
    }

    if (reactionsOk) this.reactions.draw(c.canvas.getContext('2d')!, s, c.personLayer, c.personBounds(s, !!screen));
  }
}