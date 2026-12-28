import { reportError } from '../core/events.js';

/**
 * IndexedDB wrapper. iOS can drop the database connection while the app is in the
 * background, so every transaction reopens the database and retries once if that happened.
 */
const NAME = 'player';
const VERSION = 1;

/** Each entry upgrades from version (index) to (index + 1). Append only, never edit. */
const MIGRATIONS = [
  (db) => {
    db.createObjectStore('tracks', { keyPath: 'id' }).createIndex('fp', 'fp', { unique: true });
    db.createObjectStore('files', { keyPath: 'id' });
    db.createObjectStore('art', { keyPath: 'id' });
    db.createObjectStore('playlists', { keyPath: 'id' });
    db.createObjectStore('kv');
  },
];

const LOST = new Set(['InvalidStateError', 'UnknownError', 'AbortError']);

export class Database {
  #opening = null;

  #open() {
    this.#opening ??= new Promise((resolve, reject) => {
      const req = indexedDB.open(NAME, VERSION);
      req.onupgradeneeded = (e) => {
        for (let v = e.oldVersion; v < VERSION; v++) MIGRATIONS[v](req.result, req.transaction);
      };
      req.onblocked = () => reportError(new Error('Database upgrade is waiting for another window'), 'db');
      req.onerror = () => { this.#opening = null; reject(req.error); };
      req.onsuccess = () => {
        const db = req.result;
        const drop = () => { this.#opening = null; };
        db.onclose = drop;
        db.onversionchange = () => { db.close(); drop(); };
        resolve(db);
      };
    });
    return this.#opening;
  }

  /**
   * Runs `work(stores)` in one transaction. `work` must be synchronous and may return an
   * IDBRequest, whose result is the resolved value. Resolves only after the data is committed.
   */
  async tx(names, mode, work) {
    try {
      return await this.#run(names, mode, work);
    } catch (err) {
      if (!LOST.has(err?.name)) throw err;
      this.#opening?.then((db) => db.close(), () => {});
      this.#opening = null;
      return this.#run(names, mode, work);
    }
  }

  async #run(names, mode, work) {
    const db = await this.#open();
    return new Promise((resolve, reject) => {
      const list = [].concat(names);
      const tx = db.transaction(list, mode);
      const stores = Object.fromEntries(list.map((n) => [n, tx.objectStore(n)]));
      let out;
      let thrown = null;
      tx.oncomplete = () => resolve(out instanceof IDBRequest ? out.result : out);
      tx.onabort = () => reject(thrown ?? tx.error ?? new DOMException('Transaction aborted', 'AbortError'));
      tx.onerror = (e) => { thrown ??= e.target.error; };
      try { out = work(stores); } catch (err) {
        thrown = err;
        try { tx.abort(); } catch { reject(err); }
      }
    });
  }

  get(store, key) { return this.tx(store, 'readonly', (s) => s[store].get(key)); }
  getAll(store) { return this.tx(store, 'readonly', (s) => s[store].getAll()); }
  put(store, value, key) {
    return this.tx(store, 'readwrite', (s) => { key === undefined ? s[store].put(value) : s[store].put(value, key); });
  }
  delete(store, key) { return this.tx(store, 'readwrite', (s) => { s[store].delete(key); }); }
}
