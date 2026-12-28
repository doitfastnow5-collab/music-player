import { reportError } from '../core/events.js';

/** Lock screen, Control Center, Bluetooth and AirPods controls. */
export class MediaControls {
  #ms = navigator.mediaSession ?? null;
  #player;
  #art = new Map(); // art id -> data URL
  #posKey = '';

  constructor(player) {
    this.#player = player;
    if (!this.#ms) return;
    this.#register();
    player.on('track', () => { this.#metadata(); this.#position(true); });
    player.on('time', () => this.#position());
    player.on('duration', () => this.#position(true));
    player.on('state', () => {
      this.#ms.playbackState = player.track ? (player.playing ? 'playing' : 'paused') : 'none';
      this.#position(true);
    });
    // iOS forgets the previous/next buttons unless they are registered again once sound plays.
    player.on('started', () => { this.#register(); this.#metadata(); });
  }

  #register() {
    const p = this.#player;
    const set = (action, fn) => { try { this.#ms.setActionHandler(action, fn); } catch { /* not offered here */ } };
    set('play', () => p.play());
    set('pause', () => p.pause());
    set('stop', () => p.pause());
    set('previoustrack', () => p.previous());
    set('nexttrack', () => p.next());
    set('seekto', (d) => { if (Number.isFinite(d.seekTime)) p.seek(d.seekTime); });
    // With these set, iOS shows 10-second buttons in place of previous and next.
    set('seekbackward', null);
    set('seekforward', null);
  }

  #metadata() {
    const t = this.#player.track;
    if (!t) { this.#ms.metadata = null; return; }
    const src = this.#art.get(t.artId);
    const artwork = src ? [{ src, sizes: '600x600', type: 'image/jpeg' }]
      : [{ src: new URL('icons/icon-512.png', document.baseURI).href, sizes: '512x512', type: 'image/png' }];
    try {
      this.#ms.metadata = new MediaMetadata({ title: t.title, artist: t.artist || 'Unknown artist', album: t.album, artwork });
    } catch (err) { reportError(err, 'mediaSession.metadata'); }
    if (t.artId && !src) this.prepare([t]).then(() => { if (this.#player.track?.id === t.id && this.#art.has(t.artId)) this.#metadata(); });
  }

  /** Reads artwork ahead of time so the lock screen changes together with the song. */
  async prepare(tracks) {
    const want = tracks.map((t) => t?.artId).filter(Boolean);
    for (const id of [...this.#art.keys()]) if (!want.includes(id) && id !== this.#player.track?.artId) this.#art.delete(id);
    await Promise.all(want.map(async (id) => {
      if (this.#art.has(id)) return;
      try {
        const blob = await this.#player.library.artBlob(id);
        if (blob) this.#art.set(id, await dataURL(blob));
      } catch (err) { reportError(err, 'mediaSession.artwork'); }
    }));
  }

  #position(force = false) {
    if (!this.#ms.setPositionState) return;
    const { duration, position, playing } = this.#player;
    const key = `${Math.floor(position / 5)}|${playing}`;
    if (!force && key === this.#posKey) return;
    this.#posKey = key;
    try {
      if (duration > 0) this.#ms.setPositionState({ duration, position: Math.min(position, duration), playbackRate: 1 });
      else this.#ms.setPositionState();
    } catch { /* unsupported values are ignored */ }
  }
}

const dataURL = (blob) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(r.result);
  r.onerror = () => reject(r.error);
  r.readAsDataURL(blob);
});
