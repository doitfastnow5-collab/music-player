import { uid } from '../core/util.js';

/**
 * Playback queue: pure logic, no audio. `items` is the play order; while shuffle is on,
 * `original` remembers the unshuffled order so turning shuffle off restores it.
 */
export class Queue {
  constructor(random = Math.random) {
    this.random = random;
    this.items = [];
    this.original = null;
    this.index = -1;
    this.repeat = 'off'; // off | all | one
    this.shuffle = false;
    this.radio = false; // similar songs are added as it goes, instead of starting over
  }

  get length() { return this.items.length; }
  get current() { return this.items[this.index] ?? null; }
  get currentId() { return this.current?.trackId ?? null; }

  /** Replaces the queue. With shuffle on, the chosen song plays first and the rest are shuffled. */
  set(trackIds, start = 0) {
    this.items = trackIds.map(entry);
    this.original = null;
    this.index = this.items.length ? Math.min(Math.max(start, 0), this.items.length - 1) : -1;
    if (this.shuffle) this.#applyShuffle();
  }

  /* Where a skip leads. In a list, skips wrap around at both ends. With similar songs there is
     nothing after the last one yet (-1), and nothing before the first. */
  nextIndex() {
    if (this.radio && this.index + 1 >= this.length) return -1;
    return this.length ? (this.index + 1) % this.length : -1;
  }
  prevIndex() {
    if (this.radio && this.index === 0) return 0;
    return this.length ? (this.index - 1 + this.length) % this.length : -1;
  }
  get upcoming() { return this.length - this.index - 1; }
  /** What follows when a song finishes by itself; -1 means playback stops. */
  autoIndex() {
    if (!this.length) return -1;
    if (this.repeat === 'one') return this.index;
    if (this.index + 1 < this.length) return this.index + 1;
    return this.repeat === 'all' ? 0 : -1;
  }
  idAt(i) { return this.items[i]?.trackId ?? null; }
  goto(i) { if (i >= 0 && i < this.length) this.index = i; }

  setShuffle(on) {
    if (on === this.shuffle) return;
    this.shuffle = on;
    if (on) this.#applyShuffle();
    else if (this.original) {
      const cur = this.current;
      this.items = this.original;
      this.original = null;
      this.index = cur ? this.items.indexOf(cur) : -1;
    }
  }

  #applyShuffle() {
    if (!this.length) return;
    const cur = this.current;
    this.original = [...this.items];
    const rest = this.items.filter((e) => e !== cur);
    for (let i = rest.length - 1; i > 0; i--) {
      const j = Math.floor(this.random() * (i + 1));
      [rest[i], rest[j]] = [rest[j], rest[i]];
    }
    this.items = [cur, ...rest];
    this.index = 0;
  }

  playNext(trackIds) { this.#insert(trackIds, this.index + 1, true); }
  append(trackIds) { this.#insert(trackIds, this.length, false); }

  #insert(trackIds, at, afterCurrent) {
    const fresh = trackIds.map(entry);
    if (this.original) {
      const pos = afterCurrent && this.current ? this.original.indexOf(this.current) + 1 : this.original.length;
      this.original.splice(pos, 0, ...fresh);
    }
    this.items.splice(at, 0, ...fresh);
    if (this.index < 0 && this.items.length) this.index = 0;
  }

  move(from, to) {
    if (from === to || !this.items[from] || !this.items[to]) return;
    const cur = this.current;
    this.items.splice(to, 0, ...this.items.splice(from, 1));
    this.index = this.items.indexOf(cur);
  }

  /** Removes one entry. Returns true when it was the current one (index then points at its successor). */
  removeAt(i) {
    const gone = this.items[i];
    return gone ? this.#drop((e) => e === gone) : false;
  }
  removeTracks(ids) { const set = new Set(ids); return this.#drop((e) => set.has(e.trackId)); }

  #drop(match) {
    const cur = this.current;
    const lostCurrent = !!cur && match(cur);
    const before = this.items.slice(0, Math.max(this.index, 0)).filter((e) => !match(e)).length;
    this.items = this.items.filter((e) => !match(e));
    if (this.original) this.original = this.original.filter((e) => !match(e));
    if (!this.length) { this.index = -1; this.original = null; }
    else this.index = lostCurrent ? before % this.length : this.items.indexOf(cur);
    return lostCurrent;
  }

  clearUpcoming() {
    const keep = new Set(this.items.slice(0, this.index + 1));
    this.#drop((e) => !keep.has(e));
  }
  clear() { this.items = []; this.original = null; this.index = -1; }

  serialize() {
    const order = new Map(this.items.map((e, i) => [e, i]));
    return {
      ids: this.items.map((e) => e.trackId), index: this.index, repeat: this.repeat, shuffle: this.shuffle, radio: this.radio,
      original: this.original?.map((e) => order.get(e)) ?? null,
    };
  }

  /** Restores a saved queue, dropping songs that no longer exist. */
  restore(data, exists = () => true) {
    if (!data || !Array.isArray(data.ids)) return;
    this.items = data.ids.map(entry);
    this.index = Number.isInteger(data.index) && this.items[data.index] ? data.index : (this.items.length ? 0 : -1);
    this.repeat = ['off', 'all', 'one'].includes(data.repeat) ? data.repeat : 'off';
    this.shuffle = !!data.shuffle;
    this.radio = !!data.radio;
    const o = data.original;
    this.original = this.shuffle && Array.isArray(o) && o.length === this.length && new Set(o).size === o.length && o.every((i) => this.items[i])
      ? o.map((i) => this.items[i]) : (this.shuffle && this.length ? [...this.items] : null);
    this.#drop((e) => !exists(e.trackId));
  }
}

const entry = (trackId) => ({ qid: uid(), trackId });
