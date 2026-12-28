import { db, library } from '../app.js';
import { offlineState } from './offline.js';
import { readErrors } from './events.js';
import { formatBytes, isStandalone, uid } from './util.js';
import { makeWav } from '../player/engine.js';

const iosVersion = () => {
  // Safari freezes the OS version in its user agent, so the Safari version is the reliable one.
  const m = navigator.userAgent.match(/Version\/([\d.]+)/);
  return m ? `Safari ${m[1]}` : navigator.userAgent.replace(/^.*(Chrome\/\d+).*$/, '$1').slice(0, 60);
};

/** Real checks, run on this very device. Nothing is added to the library. */
export async function runChecks() {
  const results = [];
  const check = async (name, fn) => {
    try { const detail = await fn(); results.push({ name, ok: detail !== false, detail: typeof detail === 'string' ? detail : '' }); } catch (err) {
      results.push({ name, ok: false, detail: err?.message ?? String(err) });
    }
  };
  await check('Opened from the Home Screen', () => (isStandalone() ? iosVersion() : Promise.reject(new Error('Open the app from its Home Screen icon. Safari keeps a separate library.'))));
  await check('Saving and reading audio', async () => {
    const key = `check-${uid()}`;
    const blob = makeWav(1, () => 0);
    await db.put('files', { id: key, blob, type: blob.type });
    try {
      const back = await db.get('files', key);
      const [a, b] = await Promise.all([blob.arrayBuffer(), back.blob.arrayBuffer()]);
      if (a.byteLength !== b.byteLength) throw new Error('The stored file differs from the original.');
    } finally { await db.delete('files', key); }
  });
  await check('Protected storage', async () => {
    const kept = await navigator.storage?.persist?.();
    const est = await navigator.storage?.estimate?.();
    if (!kept) throw new Error('iOS has not granted it yet. Import music, then check again.');
    return est?.quota ? `${formatBytes(est.quota - est.usage)} available` : '';
  });
  await check('Works without internet', async () => {
    const s = await offlineState();
    if (!s.ready) throw new Error('The app is not fully saved yet. Stay online, close the app and open it again.');
    return `Version ${s.version}`;
  });
  await check('Lock screen controls available', () => 'mediaSession' in navigator && 'setPositionState' in navigator.mediaSession);
  const el = document.createElement('audio');
  const formats = { MP3: 'audio/mpeg', 'M4A (AAC)': 'audio/mp4; codecs="mp4a.40.2"', FLAC: 'audio/flac', WAV: 'audio/wav', 'Ogg Opus': 'audio/ogg; codecs="opus"', 'Ogg Vorbis': 'audio/ogg; codecs="vorbis"' };
  await check('Audio formats', () => Object.entries(formats).filter(([, type]) => el.canPlayType(type)).map(([n]) => n).join(', ') || false);
  return results;
}

export async function deviceReport() {
  const off = await offlineState();
  const est = await navigator.storage?.estimate?.().catch(() => null);
  return [
    `App version: ${off.version}, offline ready: ${off.ready}`, `Browser: ${navigator.userAgent}`,
    `Home Screen app: ${isStandalone()}`, `Audio session: ${navigator.audioSession?.type ?? 'not supported'}`,
    `Songs: ${library.size}, playlists: ${library.playlists().length}`,
    `Storage: ${est ? `${formatBytes(est.usage)} of ${formatBytes(est.quota)}` : 'unknown'}, protected: ${await navigator.storage?.persisted?.().catch(() => 'unknown')}`,
    'Problems:', ...readErrors().map((e) => `${new Date(e.at).toISOString()} [${e.where}] ${e.message}`),
  ].join('\n');
}
