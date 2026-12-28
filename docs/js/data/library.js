import { Emitter, reportError } from '../core/events.js';
import { collator, normalize, uid } from '../core/util.js';
import { canSave, fetchSong, streamURL } from '../online/catalog.js';

const ART_CACHE = 240;

/** The music library. Track details live in memory; audio stays on disk until it is played. */
export class Library extends Emitter {
  #db;
  #tracks = new Map();
  #visiting = new Map(); // online songs that were found or played, but not added
  #playlists = new Map();
  #keys = new Map(); // id -> search text
  #art = new Map(); // `${id}:${size}` -> object URL, oldest first
  #artPending = new Map();
  #removing = new Set();

  constructor(db) { super(); this.#db = db; }

  async load() {
    const [tracks, playlists] = await Promise.all([this.#db.getAll('tracks'), this.#db.getAll('playlists')]);
    this.#tracks = new Map(tracks.map((t) => [t.id, t]));
    this.#playlists = new Map(playlists.map((p) => [p.id, p]));
    this.#keys.clear();
    for (const t of tracks) this.#index(t);
  }

  /* ---------- reading ---------- */
  get size() { return this.#tracks.size; }
  get(id) { return this.#tracks.get(id) ?? this.#visiting.get(id); }
  has(id) { return this.#tracks.has(id) || this.#visiting.has(id); }
  isKept(id) { return this.#tracks.has(id); }
  all() { return [...this.#tracks.values()]; }
  totalBytes() { let n = 0; for (const t of this.#tracks.values()) n += t.size || 0; return n; }
  findByFingerprint(fp) { for (const t of this.#tracks.values()) if (t.fp === fp) return t; return undefined; }

  sorted(by = 'title') {
    const list = this.all();
    const title = (a, b) => collator.compare(a.title, b.title);
    if (by === 'added') return list.sort((a, b) => b.addedAt - a.addedAt || title(a, b));
    if (by === 'artist') {
      return list.sort((a, b) => collator.compare(a.artist || '\uffff', b.artist || '\uffff')
        || collator.compare(a.album, b.album) || albumOrder(a, b));
    }
    return list.sort((a, b) => title(a, b) || collator.compare(a.artist, b.artist));
  }

  favorites() { return this.all().filter((t) => t.favorite).sort((a, b) => b.favorite - a.favorite); }

  recent() {
    return this.all().filter((t) => t.lastPlayedAt)
      .sort((a, b) => b.lastPlayedAt - a.lastPlayedAt);
  }

  search(query) {
    const words = normalize(query).split(' ').filter(Boolean);
    if (!words.length) return [];
    const hits = [];
    for (const t of this.#tracks.values()) {
      const key = this.#keys.get(t.id);
      if (words.every((w) => key.includes(w))) hits.push([normalize(t.title).startsWith(words[0]) ? 0 : 1, t]);
    }
    return hits.sort((a, b) => a[0] - b[0] || collator.compare(a[1].title, b[1].title)).map((x) => x[1]);
  }

  albums() {
    return this.#group((t) => t.album && [albumKey(t), t.album, t.albumArtist || t.artist], albumOrder);
  }

  artists() {
    return this.#group((t) => t.artist && [normalize(t.artist), t.artist, ''],
      (a, b) => collator.compare(a.album, b.album) || albumOrder(a, b));
  }

  #group(describe, order) {
    const map = new Map();
    for (const t of this.#tracks.values()) {
      const d = describe(t);
      if (!d) continue;
      const [key, name, sub] = d;
      let g = map.get(key);
      if (!g) map.set(key, (g = { key, name, sub, artId: null, tracks: [] }));
      g.tracks.push(t);
      g.artId ??= t.artId;
    }
    for (const g of map.values()) g.tracks.sort(order);
    return [...map.values()].sort((a, b) => collator.compare(a.name, b.name));
  }

  async file(id) {
    const rec = await this.#db.get('files', id);
    if (!rec) return this.#online(id);
    return rec.blob ?? new Blob([rec.buffer], { type: rec.type });
  }

  /** The address of an online song that is not on the phone: it starts at once, while the rest still loads. */
  streamOf(id) { const t = this.get(id); return t?.remote && !t.size ? streamURL(t.remote) : null; }
  /** True for a song in the library that still has to be saved on the phone. */
  needsSaving(id) { const t = this.#tracks.get(id); return !!t && !t.size && canSave(t.remote); }

  /** Gets an online song. If it is in the library and its source allows it, it is also saved. */
  async #online(id) {
    const track = this.get(id);
    if (!track?.remote) return null;
    const audio = await fetchSong(track);
    if (typeof audio !== 'string' && canSave(track.remote) && this.#tracks.has(id)) {
      this.#save(id, audio).catch((err) => reportError(err, 'online:save')); // it still plays when the phone is full
    }
    return audio;
  }

  async #save(id, blob) {
    const buffer = await blob.arrayBuffer();
    if (!this.#tracks.has(id) || this.#removing.has(id)) return;
    await this.#db.put('files', { id, buffer, type: blob.type });
    if (this.#tracks.has(id)) await this.update(id, { size: blob.size }); else await this.#db.delete('files', id);
  }

  /** Makes found online songs playable without adding them to the library. */
  visit(tracks) { for (const t of tracks) if (!this.has(t.id)) this.#visiting.set(t.id, t); }

  /** Adds online songs to the library. */
  async keep(ids) {
    const now = Date.now();
    const fresh = [].concat(ids).filter((id) => !this.#tracks.has(id) && this.#visiting.has(id)).map((id) => ({ ...this.#visiting.get(id), addedAt: now }));
    if (!fresh.length) return;
    await this.#db.tx('tracks', 'readwrite', (s) => { for (const t of fresh) s.tracks.put(t); });
    for (const t of fresh) { this.#visiting.delete(t.id); this.#tracks.set(t.id, t); this.#index(t); }
    this.emit('change', { kind: 'add', ids: fresh.map((t) => t.id) });
    this.#download(fresh.filter((t) => canSave(t.remote)).map((t) => t.id));
  }

  /** Saves added songs one after another, so they also play without internet. */
  async #download(ids) {
    for (const id of ids) {
      if (!this.#tracks.has(id) || this.#tracks.get(id).size) continue;
      try { await this.file(id); } catch (err) { reportError(err, 'online:download'); return; } // tried again when played
    }
  }

  /* ---------- writing ---------- */

  /** Saves details, audio and artwork together: either everything is stored or nothing is. */
  async add(track, blob, art) {
    const write = (fileRecord) => this.#db.tx(['tracks', 'files', 'art'], 'readwrite', (s) => {
      // The audio must be written first: when WebKit refuses a Blob after another write in the
      // same transaction, the transaction never ends and the fallback below would never run.
      s.files.put(fileRecord);
      if (art) s.art.put(art);
      s.tracks.add(track);
    });
    try {
      await write({ id: track.id, blob, type: track.mime });
    } catch (err) {
      if (err?.name === 'QuotaExceededError' || err?.name === 'ConstraintError') throw err;
      // Some iOS versions refuse to store a file straight from the picker: store a plain copy.
      reportError(err, 'import:store-retry');
      await write({ id: track.id, buffer: await blob.arrayBuffer(), type: track.mime });
    }
    this.#tracks.set(track.id, track);
    this.#index(track);
    this.emit('change', { kind: 'add', ids: [track.id] });
  }

  async update(id, patch, art) {
    const visitor = this.#visiting.get(id);
    if (visitor) { this.#visiting.set(id, { ...visitor, ...patch }); this.emit('change', { kind: 'update', ids: [id] }); return; }
    const track = this.#tracks.get(id);
    if (!track || this.#removing.has(id)) return;
    const next = { ...track, ...patch };
    const oldArt = track.artId;
    const orphan = oldArt && next.artId !== oldArt && !this.#artInUse(oldArt, new Set([id])) ? oldArt : null;
    // Memory first, so overlapping changes build on each other; undone if saving fails.
    this.#tracks.set(id, next);
    this.#index(next);
    try {
      await this.#db.tx(['tracks', 'art'], 'readwrite', (s) => {
        if (art) s.art.put(art);
        if (orphan) s.art.delete(orphan);
        s.tracks.put(next);
      });
    } catch (err) {
      if (this.#tracks.get(id) === next) { this.#tracks.set(id, track); this.#index(track); }
      throw err;
    }
    this.emit('change', { kind: 'update', ids: [id] });
  }

  async remove(ids) {
    const gone = new Set([].concat(ids).filter((id) => this.#tracks.has(id)));
    if (!gone.size) return;
    const artIds = new Set([...gone].map((id) => this.#tracks.get(id).artId).filter(Boolean));
    const orphans = [...artIds].filter((a) => !this.#artInUse(a, gone));
    const lists = [...this.#playlists.values()].filter((p) => p.trackIds.some((id) => gone.has(id)))
      .map((p) => ({ ...p, trackIds: p.trackIds.filter((id) => !gone.has(id)) }));
    for (const id of gone) this.#removing.add(id);
    try {
      await this.#db.tx(['tracks', 'files', 'art', 'playlists'], 'readwrite', (s) => {
        for (const id of gone) { s.tracks.delete(id); s.files.delete(id); }
        for (const a of orphans) s.art.delete(a);
        for (const p of lists) s.playlists.put(p);
      });
    } finally { for (const id of gone) this.#removing.delete(id); }
    for (const id of gone) {
      const t = this.#tracks.get(id);
      this.#tracks.delete(id);
      this.#keys.delete(id);
      if (t.remote) this.#visiting.set(id, { ...t, favorite: 0, size: 0 }); // still found by the search
    }
    for (const p of lists) this.#playlists.set(p.id, p);
    this.emit('change', { kind: 'remove', ids: [...gone] });
    if (lists.length) this.emit('playlists');
  }

  async toggleFavorite(id) {
    await this.keep(id);
    const t = this.#tracks.get(id);
    if (t) await this.update(id, { favorite: t.favorite ? 0 : Date.now() });
  }

  markPlayed(id) {
    const t = this.get(id);
    return t ? this.update(id, { lastPlayedAt: Date.now(), playCount: (t.playCount || 0) + 1 }) : Promise.resolve();
  }

  async clearHistory() {
    const changed = this.all().filter((t) => t.lastPlayedAt).map((t) => ({ ...t, lastPlayedAt: 0 }));
    await this.#db.tx('tracks', 'readwrite', (s) => { for (const t of changed) s.tracks.put(t); });
    for (const t of changed) this.#tracks.set(t.id, t);
    this.emit('change', { kind: 'update', ids: changed.map((t) => t.id) });
  }

  /* ---------- playlists ---------- */
  playlists() { return [...this.#playlists.values()].sort((a, b) => collator.compare(a.name, b.name)); }
  playlist(id) { return this.#playlists.get(id); }

  async createPlaylist(name, trackIds = []) {
    await this.keep(trackIds);
    const now = Date.now();
    const p = { id: uid(), name, trackIds: [...new Set(trackIds)], createdAt: now, updatedAt: now };
    await this.#savePlaylist(p);
    return p;
  }

  renamePlaylist(id, name) { return this.#editPlaylist(id, () => ({ name })); }

  /** Adds songs that are not in the playlist yet. Resolves with how many were added. */
  async addToPlaylist(id, trackIds) {
    await this.keep(trackIds);
    let added = 0;
    await this.#editPlaylist(id, (p) => {
      const have = new Set(p.trackIds);
      const fresh = [...new Set(trackIds)].filter((t) => !have.has(t) && this.#tracks.has(t));
      added = fresh.length;
      return { trackIds: [...p.trackIds, ...fresh] };
    });
    return added;
  }

  removeFromPlaylist(id, trackId) {
    return this.#editPlaylist(id, (p) => ({ trackIds: p.trackIds.filter((t) => t !== trackId) }));
  }

  moveInPlaylist(id, from, to) {
    return this.#editPlaylist(id, (p) => {
      const trackIds = [...p.trackIds];
      trackIds.splice(to, 0, ...trackIds.splice(from, 1));
      return { trackIds };
    });
  }

  async deletePlaylist(id) {
    await this.#db.delete('playlists', id);
    this.#playlists.delete(id);
    this.emit('playlists');
  }

  async #editPlaylist(id, change) {
    const p = this.#playlists.get(id);
    if (p) await this.#savePlaylist({ ...p, ...change(p), updatedAt: Date.now() });
  }

  async #savePlaylist(p) {
    // Memory first, so two quick edits build on each other; rolled back if saving fails.
    const before = this.#playlists.get(p.id);
    this.#playlists.set(p.id, p);
    try { await this.#db.put('playlists', p); } catch (err) {
      if (before) this.#playlists.set(p.id, before); else this.#playlists.delete(p.id);
      this.emit('playlists');
      throw err;
    }
    this.emit('playlists');
  }

  /* ---------- artwork ---------- */
  peekArt(artId, size = 'thumb') { return isLink(artId) ? artId : this.#art.get(`${artId}:${size}`); }

  artURL(artId, size = 'thumb') {
    if (!artId || isLink(artId)) return Promise.resolve(artId || null);
    const key = `${artId}:${size}`;
    const hit = this.#art.get(key);
    if (hit) { this.#art.delete(key); this.#art.set(key, hit); return Promise.resolve(hit); }
    if (!this.#artPending.has(key)) {
      this.#artPending.set(key, this.#db.get('art', artId).then((rec) => {
        if (!rec) return null;
        const url = URL.createObjectURL(new Blob([rec[size]], { type: rec.type }));
        this.#art.set(key, url);
        while (this.#art.size > ART_CACHE) {
          const [oldKey, oldUrl] = this.#art.entries().next().value;
          this.#art.delete(oldKey);
          URL.revokeObjectURL(oldUrl);
        }
        return url;
      }).catch((err) => { reportError(err, 'artwork'); return null; })
        .finally(() => this.#artPending.delete(key)));
    }
    return this.#artPending.get(key);
  }

  async artBlob(artId) {
    if (isLink(artId)) return fetch(artId, { credentials: 'omit' }).then((r) => (r.ok ? r.blob() : null)).catch(() => null);
    const rec = artId && await this.#db.get('art', artId);
    return rec ? new Blob([rec.full], { type: rec.type }) : null;
  }

  #artInUse(artId, except) {
    for (const t of this.#tracks.values()) if (t.artId === artId && !except.has(t.id)) return true;
    return false;
  }

  #index(t) { this.#keys.set(t.id, normalize(`${t.title} ${t.artist} ${t.album} ${t.albumArtist} ${t.fileName}`)); }

  /* ---------- backup of everything except the audio ---------- */
  exportData() {
    const fp = (id) => this.#tracks.get(id)?.fp;
    return {
      format: 'player-backup', version: 1, exportedAt: new Date().toISOString(),
      tracks: this.all().map(({ fp: f, title, artist, album, albumArtist, trackNo, discNo, year, genre, favorite, lastPlayedAt, playCount, remote, duration, artId }) =>
        ({ fp: f, title, artist, album, albumArtist, trackNo, discNo, year, genre, favorite, lastPlayedAt, playCount, ...(remote ? { remote, duration, artId: isLink(artId) ? artId : null } : {}) })),
      playlists: this.playlists().map((p) => ({ name: p.name, tracks: p.trackIds.map(fp).filter(Boolean) })),
    };
  }

  /** Applies a backup to songs that are already imported, matched by audio fingerprint. */
  async importData(data) {
    if (data?.format !== 'player-backup' || data.version !== 1 || !Array.isArray(data.tracks) || !Array.isArray(data.playlists)) {
      throw new Error('This file is not a player backup.');
    }
    const byFp = new Map(this.all().map((t) => [t.fp, t]));
    const text = (v) => (typeof v === 'string' ? v : '');
    const num = (v) => (Number.isFinite(v) ? v : 0);
    const changed = [];
    let missing = 0;
    for (const b of data.tracks) {
      const t = byFp.get(b?.fp);
      const online = !t && ['audius', 'archive'].includes(b?.remote?.src) && text(b.remote.key) && b.fp === `${b.remote.src}:${b.remote.key}`
        ? { id: b.fp, fp: b.fp, remote: { src: b.remote.src, key: b.remote.key }, title: '', duration: num(b.duration), size: 0, mime: 'audio/mpeg', fileName: '', addedAt: Date.now(), artId: isLink(b.artId) ? b.artId : null } : null;
      if (!t && !online) { missing++; continue; }
      if (online) byFp.set(b.fp, online);
      changed.push({
        ...(t ?? online), title: text(b.title) || t?.title || 'Unknown song', artist: text(b.artist), album: text(b.album), albumArtist: text(b.albumArtist),
        trackNo: num(b.trackNo), discNo: num(b.discNo), year: text(b.year), genre: text(b.genre),
        favorite: num(b.favorite), lastPlayedAt: num(b.lastPlayedAt), playCount: num(b.playCount),
      });
    }
    const names = new Map(this.playlists().map((p) => [p.name, p]));
    const now = Date.now();
    const lists = data.playlists.filter((p) => text(p?.name) && Array.isArray(p.tracks)).map((p) => {
      const old = names.get(p.name);
      const ids = p.tracks.map((f) => byFp.get(f)?.id).filter(Boolean);
      return { id: old?.id ?? uid(), name: p.name, trackIds: [...new Set([...(old?.trackIds ?? []), ...ids])], createdAt: old?.createdAt ?? now, updatedAt: now };
    });
    await this.#db.tx(['tracks', 'playlists'], 'readwrite', (s) => {
      for (const t of changed) s.tracks.put(t);
      for (const p of lists) s.playlists.put(p);
    });
    for (const t of changed) { this.#visiting.delete(t.id); this.#tracks.set(t.id, t); this.#index(t); }
    for (const p of lists) this.#playlists.set(p.id, p);
    this.emit('change', { kind: 'update', ids: changed.map((t) => t.id) });
    this.emit('playlists');
    return { restored: changed.length, missing, playlists: lists.length };
  }
}

const isLink = (artId) => typeof artId === 'string' && artId.startsWith('https://');
const albumOrder = (a, b) => (a.discNo || 0) - (b.discNo || 0) || (a.trackNo || 0) - (b.trackNo || 0)
  || collator.compare(a.title, b.title);

export const albumKey = (t) => `${normalize(t.album)}|${normalize(t.albumArtist || t.artist)}`;
