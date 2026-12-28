/**
 * Keeps the audio of the current song and its neighbours ready to play, so a skip from the
 * lock screen can start the next song at once instead of waiting for storage.
 */
export class Sources {
  #load;
  #map = new Map(); // track id -> { url, promise }

  constructor(loadBlob) { this.#load = loadBlob; }

  peek(id) { return this.#map.get(id)?.url ?? null; }

  ensure(id) {
    let e = this.#map.get(id);
    if (!e) {
      e = { url: null, promise: null };
      this.#map.set(id, e);
      e.promise = Promise.resolve(this.#load(id)).then((blob) => {
        if (!blob) throw new Error('The audio of this song is missing from storage');
        if (this.#map.get(id) !== e) return null; // dropped while loading
        return (e.url = typeof blob === 'string' ? blob : URL.createObjectURL(blob));
      }).catch((err) => {
        if (this.#map.get(id) === e) this.#map.delete(id);
        throw err;
      });
    }
    return e.promise;
  }

  /** Forgets one song so the next ensure() reads it from storage again. */
  drop(id) {
    const e = this.#map.get(id);
    this.#map.delete(id);
    if (e?.url?.startsWith('blob:')) setTimeout(() => URL.revokeObjectURL(e.url), 1000);
  }

  retain(ids) {
    const keep = new Set(ids);
    for (const id of [...this.#map.keys()]) if (!keep.has(id)) this.drop(id);
  }
}
