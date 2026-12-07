/**
 * Mutes your microphone while you are vanished (Away Mode), without fighting the site's own mute.
 *
 * Sites mute you by setting `track.enabled = false` on the mic track. If we did the same and later
 * set it back to true, we could unmute someone who had muted themselves in Meet meanwhile. So each
 * mic track the site receives gets its own `enabled` property:
 *   - the site reads and writes it as usual and always sees its own value (its UI stays correct);
 *   - the real track is only live when the site wants it on AND we are not muting.
 * The track object itself is unchanged, so device names, settings and stop() keep working.
 *
 * Note: the site still shows you as unmuted while we mute; it simply receives silence.
 */

const nativeEnabled = Object.getOwnPropertyDescriptor(MediaStreamTrack.prototype, 'enabled')!;
const nativeClone = MediaStreamTrack.prototype.clone;

class MicGuard {
  private tracks = new Set<MediaStreamTrack>();
  private wanted = new WeakMap<MediaStreamTrack, boolean>(); // what the site last asked for
  private muted = false;

  /** True while we are holding at least one live mic silent. */
  get active(): boolean {
    return this.muted && [...this.tracks].some((t) => t.readyState === 'live');
  }

  /** Takes over every audio track in the stream. Never throws; on failure the track is left as it was. */
  guard(stream: MediaStream): void {
    for (const track of stream.getAudioTracks()) {
      try { this.guardTrack(track); } catch (err) { console.warn('[CamStudio] Could not guard the mic track:', err); }
    }
  }

  /** Mute (true) or release (false) every guarded mic. */
  setMuted(muted: boolean): void {
    if (muted === this.muted) return;
    this.muted = muted;
    for (const track of this.tracks) this.apply(track);
    console.info(`[CamStudio] Mic ${muted ? 'muted while you are away' : 'restored'}`);
  }

  private guardTrack(track: MediaStreamTrack): void {
    if (this.tracks.has(track)) return;
    this.wanted.set(track, nativeEnabled.get!.call(track) as boolean);
    const guard = this;
    Object.defineProperty(track, 'enabled', {
      configurable: true,
      get() { return guard.wanted.get(track) ?? true; },
      set(value: boolean) { guard.wanted.set(track, !!value); guard.apply(track); },
    });
    // A copy the site makes must obey the same rules.
    track.clone = function () {
      const copy = nativeClone.call(this);
      nativeEnabled.set!.call(copy, guard.wanted.get(track) ?? true);
      try { guard.guardTrack(copy); } catch { /* leave the copy unguarded rather than fail */ }
      return copy;
    };
    track.addEventListener('ended', () => this.tracks.delete(track));
    this.tracks.add(track);
    this.apply(track);
  }

  private apply(track: MediaStreamTrack): void {
    nativeEnabled.set!.call(track, (this.wanted.get(track) ?? true) && !this.muted);
  }
}

export const micGuard = new MicGuard();
