import { Emitter, reportError } from '../core/events.js';
import { debounce, isIOS } from '../core/util.js';
import { mix, similarOnline, similarOwn } from '../online/similar.js';
import { MediaControls } from './mediasession.js';
import { Queue } from './queue.js';
import { Sources } from './sources.js';

const POSITION_KEY = 'player.position';
const PAST = 30; // heard songs that "previous" can still go back to

/**
 * Connects queue, storage and audio engine. Events:
 * track, state, time, duration, queue, modes, started, notice
 */
export class Player extends Emitter {
  #engine;
  #db;
  #sources;
  #media;
  #token = 0;
  #wantPlay = false; // play was requested while the song is still being read from storage
  #loading = false;
  #arriving = false; // the current song comes over the internet and has not started yet
  #heard = 0;
  #heardAt = 0;
  #counted = false;
  #failures = 0;
  #retried = null;
  #hiddenWhilePaused = false;
  #guests = new Map(); // temporary songs of the device check, never stored
  #saved = null;
  #saveQueue = debounce(() => this.#persistQueue(), 250);

  constructor({ library, engine, db }) {
    super();
    this.library = library;
    this.#engine = engine;
    this.#db = db;
    this.queue = new Queue();
    this.#sources = new Sources((id) => this.#guests.get(id)?.blob ?? library.file(id));
    this.#media = new MediaControls(this);

    engine.on('state', () => {
      this.emit('state');
      if (!engine.playing) this.#persistPosition();
    });
    engine.on('playing', () => { this.#failures = 0; this.emit('started'); if (this.#arriving) { this.#arriving = false; this.#prepare(); } this.#keepGoing(); });
    engine.on('time', () => { if (!this.#loading) this.#onTime(); });
    engine.on('duration', (d) => {
      if (this.#loading) return;
      const t = this.track;
      if (t && d && this.library.has(t.id) && Math.abs((t.duration || 0) - d) > 1) {
        this.library.update(t.id, { duration: d }).catch((err) => reportError(err, 'duration'));
      }
      this.emit('duration');
    });
    engine.on('boundary', () => { if (!this.#loading) this.#songFinished(); });
    engine.on('ended', () => {
      engine.seek(0);
      this.#resetCount(0);
      this.emit('state');
    });
    engine.on('blocked', () => this.emit('notice', { text: 'Tap play to start the music.' }));
    engine.on('stuck', (e) => this.emit('notice', { text: e?.network ? 'The internet connection is too slow for this song. Try another one.' : 'iOS stopped the sound. Close the app completely and open it again.', error: true }));
    engine.on('error', (e) => { if (!this.#loading) this.#onError(e); });

    library.on('change', ({ kind, ids }) => {
      if (kind === 'remove') this.#onRemoved(ids);
      else if (kind === 'update' && ids.includes(this.track?.id)) this.emit('track');
    });

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        this.#persistPosition();
        this.#saveQueue.flush();
        if (!engine.playing) this.#hiddenWhilePaused = true;
      } else {
        engine.sync();
        if (!engine.playing) this.#hiddenWhilePaused = true;
      }
    });
    addEventListener('pagehide', () => { this.#persistPosition(); this.#saveQueue.flush(); });
  }

  /* ---------- state ---------- */
  get track() { return this.#resolve(this.queue.currentId); }
  get playing() { return this.#engine.playing || this.#wantPlay; }
  get waiting() { return this.#wantPlay || this.#engine.waiting; }
  get position() { return this.#loading ? this.#pendingAt : this.#engine.position; }
  get duration() { return (!this.#loading && this.#engine.duration) || this.track?.duration || 0; }
  get checking() { return this.#guests.size > 0; }
  resolve(id) { return this.#resolve(id); }
  #resolve(id) { return id ? this.#guests.get(id)?.track ?? this.library.get(id) ?? null : null; }

  /** Restores the previous session, paused at the same place. */
  async restore() {
    this.queue.restore(await this.#db.get('kv', 'queue'), (id) => this.library.has(id));
    let at = 0;
    try {
      const pos = JSON.parse(localStorage.getItem(POSITION_KEY));
      if (pos?.id === this.queue.currentId) at = Number(pos.t) || 0;
    } catch { /* no saved position */ }
    this.emit('modes');
    this.emit('queue');
    if (this.queue.current) this.#start(false, at);
  }

  /* ---------- transport ---------- */
  playTracks(ids, start = 0, { shuffle } = {}) {
    if (!ids.length) return;
    if (shuffle !== undefined && shuffle !== this.queue.shuffle) {
      this.queue.shuffle = shuffle;
      this.emit('modes');
    }
    this.queue.radio = false;
    this.queue.set(ids, start);
    this.#queueChanged();
    this.#start(true);
  }

  /** Plays one song, followed by similar songs. The songs heard before it stay reachable with "previous". */
  playSong(id) {
    const past = this.queue.items.slice(0, this.queue.index + 1).map((e) => e.trackId).filter((x) => x !== id).slice(-PAST);
    if (this.queue.shuffle) { this.queue.shuffle = false; this.emit('modes'); }
    this.queue.radio = true;
    this.queue.set([...past, id], past.length);
    this.#queueChanged();
    this.#start(true);
  }

  playAt(index) {
    if (!this.queue.items[index]) return;
    this.queue.goto(index);
    this.#queueChanged();
    this.#start(true);
  }

  toggle() { if (this.playing) this.pause(); else this.play(); }

  play() {
    if (!this.track) return;
    if (this.#loading) { this.#wantPlay = true; this.#engine.unlock(); this.emit('state'); return; }
    if (!this.#engine.hasSource) { this.#start(true, this.position); return; }
    // iOS 26 can play silently after a home-screen app was reopened; a fresh source avoids it.
    if (this.#hiddenWhilePaused && !document.hidden && isIOS()) this.#engine.reload();
    this.#hiddenWhilePaused = false;
    this.#engine.play();
  }

  pause() {
    this.#wantPlay = false;
    this.#engine.pause();
  }

  next() {
    // A list of one song has no next song of its own either.
    if (this.queue.length === 1 && !this.checking) this.queue.radio = true;
    const index = this.queue.nextIndex();
    if (index >= 0) { this.#skip(index); return; }
    const from = this.queue.current;
    if (!from) return;
    const resume = this.playing;
    this.emit('notice', { text: 'Finding a similar song…' });
    this.#findSimilar().then(() => {
      if (this.queue.current !== from) return; // something else was chosen meanwhile
      const i = this.queue.nextIndex();
      if (i >= 0) this.#skip(i, resume); else this.emit('notice', { text: 'No similar song was found. Check the internet connection.', error: true });
    });
  }

  previous() {
    const index = this.queue.prevIndex();
    if (index === this.queue.index) this.seek(0); else this.#skip(index);
  }

  /** Looks for more songs in time, so the next one is ready before this one ends. */
  #keepGoing() { if (this.queue.radio && this.queue.upcoming < 3 && !this.checking) this.#findSimilar(); }

  #finding = null;
  #findSimilar() {
    const seed = this.track;
    if (!seed) return Promise.resolve();
    if (this.#finding?.id === seed.id) return this.#finding.done;
    const finding = { id: seed.id, done: null };
    finding.done = (async () => {
      const online = await similarOnline(seed).catch((err) => { reportError(err, 'similar'); return []; });
      if (this.#finding !== finding || !this.queue.radio || this.checking) return;
      const heard = this.queue.items.map((e) => this.#resolve(e.trackId)).filter(Boolean);
      const songs = mix(similarOwn(seed, this.library.all()).slice(0, 4), online, heard);
      if (!songs.length) return;
      this.library.visit(songs);
      this.queue.append(songs.map((t) => t.id));
      this.#queueChanged();
    })().finally(() => { if (this.#finding === finding) this.#finding = null; });
    this.#finding = finding;
    return finding.done;
  }

  #skip(index, resume = this.playing) {
    if (index < 0) return;
    this.queue.goto(index);
    this.#queueChanged();
    this.#start(resume);
  }

  seek(sec) {
    if (this.#loading) { this.#pendingAt = Math.max(0, sec); this.emit('time'); return; }
    this.#engine.seek(sec);
    this.#persistPosition();
  }
  seekBy(delta) { this.seek(Math.max(0, this.position + delta)); }

  setShuffle(on) { this.queue.setShuffle(on); this.emit('modes'); this.#queueChanged(); }
  cycleRepeat() {
    this.queue.repeat = { off: 'all', all: 'one', one: 'off' }[this.queue.repeat];
    this.emit('modes');
    this.#queueChanged();
  }

  /** Replaces the audio element. For the rare case that iOS plays without any sound. */
  resetAudio() { this.#engine.reload(true); }

  /* ---------- queue editing ---------- */
  playNext(ids) { this.#insert(ids, 'playNext'); }
  addToQueue(ids) { this.#insert(ids, 'append'); }
  #insert(ids, how) {
    if (!ids.length) return;
    const wasEmpty = !this.queue.length;
    this.queue[how](ids);
    this.#queueChanged();
    if (wasEmpty) this.#start(false);
  }
  moveInQueue(from, to) { this.queue.move(from, to); this.#queueChanged(); }
  removeFromQueue(index) {
    const resume = this.playing;
    const lost = this.queue.removeAt(index);
    this.#queueChanged();
    if (lost) this.#afterLoss(resume);
  }
  clearUpcoming() { this.queue.clearUpcoming(); this.#queueChanged(); }

  /* ---------- internals ---------- */
  #pendingAt = 0;

  #start(autoplay, at = 0) {
    const token = ++this.#token;
    const id = this.queue.currentId;
    this.#resetCount(at);
    if (id !== this.#retried) this.#retried = null;
    if (!id) return this.#stopAll();
    this.#applyMode();

    // An online song that is not here yet is played while it loads, so a tap is answered at once.
    const url = this.#sources.peek(id) ?? (this.#retried === id || this.#guests.has(id) ? null : this.library.streamOf(id));
    this.#arriving = !!url?.startsWith('http');
    if (url) {
      this.#loading = false;
      this.#wantPlay = false;
      this.#engine.setSource(url, at);
      if (autoplay) this.#engine.play(); else this.#engine.pause();
      this.#hiddenWhilePaused = false;
      this.emit('track');
      this.#prepare();
      return undefined;
    }

    this.#loading = true;
    this.#pendingAt = at;
    this.#wantPlay = autoplay;
    if (autoplay && !this.#engine.playing) this.#engine.unlock();
    this.emit('track');
    this.emit('state');
    this.#sources.ensure(id).then((ready) => {
      if (token !== this.#token || !ready) return;
      const play = this.#wantPlay;
      this.#loading = false;
      this.#wantPlay = false;
      this.#engine.setSource(ready, this.#pendingAt);
      if (play) this.#engine.play(); else this.#engine.pause();
      this.#hiddenWhilePaused = false;
      this.emit('state');
      this.#prepare();
    }).catch((err) => {
      if (token !== this.#token) return;
      this.#loading = false;
      this.#onError({ message: err.message, storage: true, play: this.#wantPlay });
    });
    return undefined;
  }

  #stopAll() {
    this.#loading = false;
    this.#wantPlay = false;
    this.#engine.clear();
    this.#sources.retain([]);
    this.emit('track');
    this.emit('state');
  }

  #applyMode() {
    const auto = this.queue.autoIndex();
    this.#engine.setMode(auto < 0 ? 'none' : auto === this.queue.index ? 'repeat' : 'advance');
  }

  /** Gets the songs that any skip or song end could lead to ready in advance. */
  #prepare() {
    const q = this.queue;
    const ids = [...new Set([q.index, q.autoIndex(), q.nextIndex(), q.prevIndex()].map((i) => q.idAt(i)).filter(Boolean))];
    this.#sources.retain(ids);
    const streaming = !this.#sources.peek(q.currentId) && this.library.streamOf(q.currentId) && !this.library.needsSaving(q.currentId);
    // The song that is wanted now gets the whole connection first; its neighbours follow once it plays.
    const wanted = ids.filter((id) => (id === q.currentId ? !streaming : !this.#arriving || !this.library.streamOf(id)));
    for (const id of wanted) this.#sources.ensure(id).catch((err) => reportError(err, 'prepare'));
    this.#media.prepare(ids.map((id) => this.#resolve(id)));
  }

  #songFinished() {
    this.#countPlay();
    // False when the user paused in the instant between the song's end and this event.
    const resume = this.#engine.playing;
    const next = this.queue.autoIndex();
    if (next < 0) return;
    if (next === this.queue.index) { // repeat: the element is already looping
      this.#resetCount(0);
      this.emit('time');
      if (resume) this.#engine.play();
      return;
    }
    this.queue.goto(next);
    this.#queueChanged();
    this.#start(resume);
  }

  #resetCount(at) {
    this.#heard = 0;
    this.#heardAt = at;
    this.#counted = false;
  }

  #onTime() {
    const t = this.#engine.position;
    const step = t - this.#heardAt;
    if (this.#engine.playing && step > 0 && step < 2) this.#heard += step;
    this.#heardAt = t;
    const need = Math.min(10, (this.duration || 20) / 2);
    if (this.#heard >= need) this.#countPlay();
    if (!document.hidden && Date.now() - this.#positionSavedAt > 5000) this.#persistPosition();
    this.emit('time');
  }

  /** Counts a song as played once, after 10 seconds or half of it. */
  #countPlay() {
    const id = this.queue.currentId;
    if (this.#counted || !this.library.has(id)) return;
    this.#counted = true;
    this.library.markPlayed(id).catch((err) => reportError(err, 'history'));
  }

  #onError(e) {
    const id = this.queue.currentId;
    const track = this.track;
    if (!track) return;
    reportError(new Error(e.message), 'playback');
    const play = e.play ?? this.#engine.playing;
    // First try: iOS can lose access to a stored file. Read it again before giving up.
    if (this.#retried !== id && !e.storage) {
      this.#retried = id;
      const at = this.#engine.position;
      const counted = this.#counted;
      this.#sources.drop(id);
      this.#start(play, at);
      this.#counted = counted;
      return;
    }
    this.emit('notice', { text: `“${track.title}” could not be played.`, error: true });
    const next = this.queue.autoIndex();
    if (play && ++this.#failures < Math.min(5, this.queue.length) && next >= 0 && next !== this.queue.index) {
      this.queue.goto(next);
      this.#queueChanged();
      this.#start(true);
    } else {
      this.#failures = 0;
      this.pause();
      // The engine still holds the previous song; without this, play would start that one.
      if (e.storage) this.#engine.clear();
      this.emit('state');
    }
  }

  #onRemoved(ids) {
    const resume = this.playing;
    const lost = this.queue.removeTracks(ids);
    this.#queueChanged();
    if (lost) this.#afterLoss(resume);
  }
  #afterLoss(resume) { if (this.queue.length) this.#start(resume); else this.#stopAll(); }

  #queueChanged() {
    this.#applyMode();
    if (!this.#loading && this.#engine.hasSource) this.#prepare();
    this.#saveQueue();
    this.emit('queue');
  }

  /* ---------- persistence ---------- */
  #positionSavedAt = 0;
  #persistPosition() {
    if (this.checking || this.#loading || !this.queue.currentId) return;
    this.#positionSavedAt = Date.now();
    try { localStorage.setItem(POSITION_KEY, JSON.stringify({ id: this.queue.currentId, t: this.#engine.position })); } catch { /* storage blocked */ }
  }
  #persistQueue() {
    if (this.checking) return;
    this.#db.put('kv', this.queue.serialize(), 'queue').catch((err) => reportError(err, 'queue'));
  }

  /* ---------- device check with generated tones ---------- */
  startCheck(guests) {
    if (this.checking) return;
    this.#saveQueue.flush();
    this.#saved = { queue: this.queue.serialize(), at: this.position };
    for (const g of guests) this.#guests.set(g.track.id, g);
    this.queue.setShuffle(false);
    this.queue.radio = false;
    this.queue.repeat = 'off';
    this.emit('modes');
    this.playTracks(guests.map((g) => g.track.id));
  }

  endCheck() {
    if (!this.checking) return;
    this.pause();
    this.#guests.clear();
    this.queue.restore(this.#saved.queue, (id) => this.library.has(id));
    const { at } = this.#saved;
    this.#saved = null;
    this.emit('modes');
    this.#queueChanged();
    this.#start(false, at);
  }
}
