import { Emitter, reportError } from '../core/events.js';
import { clamp } from '../core/util.js';

/**
 * Wraps one persistent <audio> element. Everything iOS-specific about playback lives here.
 *
 * - No Web Audio: iOS suspends an AudioContext when the screen locks.
 * - When a song ends by itself, iOS closes the audio session and refuses to start another song
 *   while locked. So whenever something follows, the element is set to loop: the session stays
 *   open, the jump back to the start is detected, and `boundary` tells the player to swap in the
 *   next song at that moment.
 * - After an iOS home-screen app is reopened, play() can succeed without any progress. A
 *   watchdog notices this and reloads the source, then replaces the element.
 *
 * Events: state, playing, time, duration, boundary, ended, blocked, error, stuck
 */
export class AudioEngine extends Emitter {
  #host;
  #el;
  #listeners;
  #url = null;
  #mode = 'none'; // none | advance | repeat
  #intent = false;
  #last = 0;
  #seekTarget = null;
  #startAt = 0;
  #unlocked = false;
  #unlocking = false;
  #failed = false;
  #still = 0;
  #recoveries = 0;
  #tick = 0;

  constructor(host) {
    super();
    this.#host = host;
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (err) { reportError(err, 'audioSession'); }
    this.#mount();
  }

  get hasSource() { return !!this.#url; }
  get playing() { return this.#intent; }
  get waiting() { return this.#intent && !!this.#url && this.#el.readyState < 3; }
  get duration() { return this.#url && Number.isFinite(this.#el.duration) ? this.#el.duration : 0; }
  get position() {
    if (!this.#url) return 0;
    if (this.#el.readyState < 1) return this.#startAt;
    return this.#seekTarget ?? this.#el.currentTime;
  }

  #mount() {
    this.#listeners?.abort();
    this.#listeners = new AbortController();
    const el = document.createElement('audio');
    el.preload = 'auto';
    el.setAttribute('playsinline', '');
    const on = (type, fn) => el.addEventListener(type, () => { if (!this.#unlocking) fn(); }, { signal: this.#listeners.signal });
    on('loadedmetadata', () => { this.#applyStart(); this.emit('duration', this.duration); });
    on('durationchange', () => this.emit('duration', this.duration));
    on('timeupdate', () => this.#onTime());
    on('seeking', () => { if (this.#seekTarget === null) this.#checkWrap(); });
    on('seeked', () => {
      if (el.seeking) return;
      this.#seekTarget = null;
      this.#last = el.currentTime;
      this.emit('time');
    });
    on('playing', () => {
      this.#unlocked = true;
      this.#still = 0;
      if (!el.paused && this.#url) this.#setIntent(true); // iOS resumes by itself after a phone call
      this.emit('playing');
    });
    on('waiting', () => this.emit('state'));
    on('canplay', () => this.emit('state'));
    on('pause', () => {
      // A pause that was not requested: phone call, unplugged headphones, another app.
      if (el.paused && !el.ended && this.#intent && this.#url) this.#setIntent(false);
    });
    on('ended', () => {
      if (this.#mode === 'none') { this.#setIntent(false); this.emit('ended'); } else this.emit('boundary');
    });
    on('error', () => {
      if (!this.#url || !el.error) return;
      this.#failed = true;
      this.#seekTarget = null;
      this.emit('error', { code: el.error.code, message: el.error.message || `media error ${el.error.code}` });
    });
    this.#unlocked = false; // iOS grants sound per element
    this.#el?.remove();
    this.#el = el;
    this.#host.append(el);
  }

  /** Loads a song. Call play() right after it, in the same step, to keep iOS satisfied. */
  setSource(url, startAt = 0) {
    this.#unlocking = false;
    this.#url = url;
    this.#failed = false;
    this.#last = 0;
    this.#still = 0;
    this.#startAt = startAt;
    this.#seekTarget = startAt > 0 ? startAt : null;
    this.#el.loop = this.#mode !== 'none';
    this.#el.src = url;
    this.emit('time');
  }

  clear() {
    this.#url = null;
    this.#seekTarget = null;
    this.#setIntent(false);
    this.#el.pause();
    this.#el.removeAttribute('src');
    this.#el.load();
    this.emit('time');
  }

  /** What happens when the song reaches its end by itself. */
  setMode(mode) {
    this.#mode = mode;
    this.#el.loop = mode !== 'none';
  }

  /**
   * iOS only allows sound after a tap. When the song still has to be read from storage, this
   * uses the tap itself to unlock the element with a moment of silence.
   */
  unlock() {
    if (this.#unlocked) return;
    this.#unlocking = true;
    this.#unlocked = true;
    this.#failed = true; // the element holds silence now, so any earlier song must be set again
    const el = this.#el;
    el.src = silence();
    el.play()?.catch(() => { this.#unlocked = false; });
  }

  play() {
    if (!this.#url) return;
    if (this.#failed) this.setSource(this.#url, this.#startAt);
    this.#setIntent(true);
    const url = this.#url;
    this.#el.play()?.catch((err) => {
      if (url !== this.#url || err?.name === 'AbortError' || err?.name === 'NotSupportedError') return;
      this.#setIntent(false);
      if (err?.name === 'NotAllowedError') this.emit('blocked'); else reportError(err, 'play');
    });
  }

  pause() {
    this.#setIntent(false);
    this.#el.pause();
  }

  seek(sec) {
    if (!this.#url || !Number.isFinite(sec)) return;
    const el = this.#el;
    if (el.readyState < 1) {
      this.#startAt = Math.max(0, sec);
      this.#seekTarget = this.#startAt;
    } else {
      this.#seekTarget = clamp(sec, 0, Math.max(0, (this.duration || sec) - 0.1));
      el.currentTime = this.#seekTarget;
    }
    this.emit('time');
  }

  /** Loads the same song again at the same place, optionally on a brand-new element. */
  reload(newElement = false) {
    if (!this.#url) return;
    const at = this.position;
    const resume = this.#intent;
    if (newElement) this.#mount();
    this.setSource(this.#url, at);
    if (resume) this.play();
  }

  /** Brings the state back in line after the app was in the background. */
  sync() {
    if (this.#intent && this.#url && this.#el.paused) this.#setIntent(false);
    this.emit('state');
    this.emit('time');
  }

  #applyStart() {
    if (this.#startAt > 0 && Math.abs(this.#el.currentTime - this.#startAt) > 0.5) {
      this.seek(this.#startAt);
    } else if (!this.#el.seeking) this.#seekTarget = null;
    this.#startAt = 0;
  }

  #onTime() {
    if (this.#el.seeking) return;
    if (this.#seekTarget !== null) { this.#seekTarget = null; this.#last = this.#el.currentTime; }
    if (this.#checkWrap()) return;
    this.#last = this.#el.currentTime;
    this.emit('time');
  }

  /** True when the looping element has just jumped from its end back to the start. */
  #checkWrap() {
    const t = this.#el.currentTime;
    if (this.#mode === 'none' || this.#last - t < 0.3) return false;
    this.#last = t;
    this.emit('boundary');
    return true;
  }

  #setIntent(on) {
    if (this.#intent !== on) {
      this.#intent = on;
      clearInterval(this.#tick);
      this.#still = 0;
      this.#recoveries = 0;
      if (on) this.#tick = setInterval(() => this.#watch(), 1000);
    }
    this.emit('state');
  }

  #watchAt = -1;
  #good = 0;
  #watch() {
    const el = this.#el;
    if (document.hidden || el.seeking || el.paused || this.#failed) { this.#still = 0; return; }
    if (el.currentTime !== this.#watchAt) {
      this.#watchAt = el.currentTime;
      this.#still = 0;
      if (++this.#good >= 5) this.#recoveries = 0;
      return;
    }
    this.#good = 0;
    // A song that is still arriving over the internet only needs time; starting over would make it worse.
    const arriving = this.#url.startsWith('http') && el.readyState < 3;
    if (++this.#still < (arriving ? 25 : 4)) return;
    this.#still = 0;
    const n = this.#recoveries++;
    reportError(new Error(`Playback stood still, recovery step ${n + 1}`), 'watchdog');
    if (n < 2) {
      this.reload(n === 1);
    } else {
      this.pause();
      this.emit('stuck', { network: arriving });
    }
  }
}

let silentUrl = null;
/** 0.1 s of silence as a WAV file, made on the device. */
function silence() {
  silentUrl ??= URL.createObjectURL(makeWav(0.1, () => 0));
  return silentUrl;
}

export function makeWav(seconds, sample, rate = 22050) {
  const n = Math.floor(seconds * rate);
  const v = new DataView(new ArrayBuffer(44 + n * 2));
  const str = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); str(8, 'WAVEfmt '); v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, clamp(sample(i / rate, seconds), -1, 1) * 32767, true);
  return new Blob([v], { type: 'audio/wav' });
}
