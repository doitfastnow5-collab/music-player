/** Creates the single instances the whole app shares. */
import { Database } from './data/db.js';
import { Library } from './data/library.js';
import { Importer } from './import/importer.js';
import { AudioEngine } from './player/engine.js';
import { Player } from './player/player.js';

export const db = new Database();
export const library = new Library(db);
export const importer = new Importer(library);
export const engine = new AudioEngine(document.getElementById('audio-host'));
export const player = new Player({ library, engine, db });

/** Small settings that must be readable immediately at start. */
export const prefs = {
  get(key, fallback) { try { return JSON.parse(localStorage.getItem(`player.${key}`)) ?? fallback; } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem(`player.${key}`, JSON.stringify(value)); } catch { /* storage blocked */ } },
};
