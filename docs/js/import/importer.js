import { Emitter, reportError } from '../core/events.js';
import { uid } from '../core/util.js';
import { fromFileName, MIME, readMetadata } from './metadata.js';
import { makeArtwork } from './artwork.js';
import { isZip, songsInZip } from './zip.js';

export const ACCEPT = 'audio/*,.mp3,.m4a,.m4b,.aac,.flac,.wav,.aif,.aiff,.caf,.ogg,.oga,.opus,.mp4,.zip,application/zip';
const PROBE_MS = 8000;
const SPARE = 20 * 1024 * 1024;

/** Imports files one at a time, so memory stays low and one bad file never stops the rest. */
export class Importer extends Emitter {
  #library;
  #cancelled = false;
  #running = null;

  constructor(library) { super(); this.#library = library; }

  get busy() { return !!this.#running; }
  cancel() { this.#cancelled = true; }

  run(files) {
    if (this.#running) return Promise.reject(new Error('An import is already running.'));
    this.#cancelled = false;
    this.#running = this.#runAll([...files]).finally(() => { this.#running = null; });
    return this.#running;
  }

  async #runAll(files) {
    const result = { total: files.length, done: 0, added: [], duplicates: [], failed: [], cancelled: false, full: false };
    const wake = await keepAwake();
    navigator.storage?.persist?.().catch(() => {});
    try {
      const items = await this.#expand(files, result);
      for (const item of items) {
        if (this.#cancelled) { result.cancelled = true; break; }
        this.emit('progress', { ...result, current: item.name });
        try {
          const file = await item.open();
          const { track, duplicate } = await this.#importOne(file);
          if (duplicate) result.duplicates.push(item.name); else result.added.push(track.id);
        } catch (err) {
          reportError(err, `import:${item.type || 'unknown type'}`);
          result.failed.push({ name: item.name, reason: explain(err) });
          if (err?.name === 'QuotaExceededError') { result.full = true; result.done++; break; }
        }
        result.done++;
      }
    } finally { wake?.release?.().catch?.(() => {}); }
    this.emit('progress', { ...result, current: null });
    this.emit('finish', result);
    return result;
  }

  /** Replaces every ZIP by the songs inside it. A ZIP that cannot be read counts as one failed file. */
  async #expand(files, result) {
    const items = [];
    for (const file of files) {
      if (this.#cancelled || !isZip(file)) { items.push({ name: file.name, type: file.type, open: () => file }); continue; }
      this.emit('progress', { ...result, current: file.name });
      try {
        const songs = await songsInZip(file);
        if (!songs.length) throw new ImportError('There are no songs in this ZIP file.');
        items.push(...songs.map((s) => ({ name: s.name, type: 'zip', open: s.open })));
      } catch (err) {
        items.push({ name: file.name, type: 'zip', open: () => { throw err; } });
      }
    }
    result.total = items.length;
    return items;
  }

  async #importOne(file) {
    if (!file.size) throw new ImportError('The file is empty.');
    const { quota, usage } = await navigator.storage?.estimate?.().catch(() => ({})) ?? {};
    if (quota && quota - usage < file.size + SPARE) throw new DOMException('Not enough space', 'QuotaExceededError');

    const fp = await fingerprint(file);
    const existing = this.#library.findByFingerprint(fp);
    if (existing) return { track: existing, duplicate: true };

    let meta;
    try { meta = await readMetadata(file); } catch (err) {
      // Damaged tags should not block a playable song.
      reportError(err, 'import:tags');
      meta = { kind: null };
    }
    const mime = MIME[meta.kind] ?? (/^(audio|video)\//.test(file.type) ? file.type : '');
    if (!mime) throw new ImportError('This is not a supported audio file.');
    const duration = await probe(file, mime);

    let art = null;
    if (meta.picture) {
      try {
        const live = new Set(this.#library.all().map((t) => t.artId));
        art = await makeArtwork(new Blob([meta.picture.data], { type: meta.picture.mime }), (id) => live.has(id));
      } catch (err) { reportError(err, 'import:artwork'); }
    }
    const name = fromFileName(file.name);
    const track = {
      id: uid(), fp, title: meta.title || name.title, artist: meta.artist || (meta.title ? '' : name.artist),
      album: meta.album || '', albumArtist: meta.albumArtist || '', trackNo: meta.trackNo || (meta.title ? 0 : name.trackNo),
      discNo: meta.discNo || 0, year: meta.year || '', genre: meta.genre || '',
      duration, size: file.size, mime, fileName: file.name, addedAt: Date.now(),
      favorite: 0, lastPlayedAt: 0, playCount: 0, artId: art?.id ?? null,
    };
    await this.#library.add(track, file.slice(0, file.size, mime), art?.record);
    const stored = await this.#library.file(track.id);
    if (stored?.size !== file.size) {
      await this.#library.remove(track.id);
      throw new ImportError('The phone did not store the whole file. Please try again.');
    }
    return { track };
  }
}

class ImportError extends Error { name = 'ImportError'; }

function explain(err) {
  if (err?.name === 'ImportError') return err.message;
  if (err?.name === 'QuotaExceededError') return 'There is not enough free storage on this iPhone.';
  if (err?.name === 'NotReadableError' || err?.name === 'NotFoundError') return 'The file could not be read. If it is in iCloud, download it in the Files app first.';
  return `It could not be imported (${err?.message || err}).`;
}

/** Identifies a recording by its size plus samples from start, middle and end. */
export async function fingerprint(file) {
  const n = 65536;
  const mid = Math.max(0, Math.floor(file.size / 2) - n / 2);
  const parts = file.size <= n * 3 ? [file] : [file.slice(0, n), file.slice(mid, mid + n), file.slice(-n)];
  const digest = await crypto.subtle.digest('SHA-256', await new Blob([...parts, String(file.size)]).arrayBuffer());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Asks the browser itself whether it can decode the file, and how long it is. */
function probe(file, mime) {
  return new Promise((resolve, reject) => {
    const el = document.createElement('audio');
    const url = URL.createObjectURL(file.slice(0, file.size, mime));
    const end = (fn, v) => {
      clearTimeout(timer);
      el.onloadedmetadata = el.ondurationchange = el.onerror = null;
      el.removeAttribute('src');
      el.load();
      URL.revokeObjectURL(url);
      fn(v);
    };
    // iOS may postpone loading; the length is then filled in on first playback.
    const timer = setTimeout(() => (el.canPlayType(mime) ? end(resolve, 0)
      : end(reject, new ImportError('This audio format cannot be played on this device.'))), PROBE_MS);
    el.onloadedmetadata = () => end(resolve, Number.isFinite(el.duration) ? el.duration : 0);
    el.onerror = () => end(reject, new ImportError('This audio format cannot be played on this device, or the file is damaged.'));
    el.preload = 'metadata';
    el.src = url;
    el.load();
  });
}

async function keepAwake() {
  try { return await navigator.wakeLock?.request('screen'); } catch { return null; }
}
