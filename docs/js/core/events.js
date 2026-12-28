/** Minimal event emitter. One listener throwing never stops the others. */
export class Emitter {
  #map = new Map();
  on(type, fn) {
    if (!this.#map.has(type)) this.#map.set(type, new Set());
    this.#map.get(type).add(fn);
    return () => this.#map.get(type)?.delete(fn);
  }
  emit(type, detail) {
    for (const fn of [...(this.#map.get(type) ?? [])]) {
      try { fn(detail); } catch (err) { reportError(err, `event:${type}`); }
    }
  }
}

/* ---- Local-only error log (never leaves the device) ---- */
const KEY = 'player.errors';
const MAX = 40;
export function readErrors() {
  try { return JSON.parse(localStorage.getItem(KEY)) ?? []; } catch { return []; }
}
export function clearErrors() { try { localStorage.removeItem(KEY); } catch { /* storage blocked */ } }
export function reportError(err, where = '') {
  const message = err?.message ? `${err.name ?? 'Error'}: ${err.message}` : String(err);
  console.warn(`[player] ${where}`, err);
  try {
    const list = readErrors();
    list.push({ at: Date.now(), where, message: message.slice(0, 300) });
    localStorage.setItem(KEY, JSON.stringify(list.slice(-MAX)));
  } catch { /* storage blocked: console only */ }
}
