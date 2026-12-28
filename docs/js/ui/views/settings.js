import { h } from '../dom.js';
import { attempt, confirmSheet, toast } from '../overlay.js';
import { page } from './library.js';
import { pickAndImport } from '../importui.js';
import { openCheck } from '../check.js';
import { deviceReport } from '../../core/device.js';
import { db, library, player, prefs } from '../../app.js';
import { checkForUpdate, offlineState } from '../../core/offline.js';
import { formatBytes, plural } from '../../core/util.js';
import { clearErrors, readErrors } from '../../core/events.js';

const row = (label, value) => h('div', { class: 'info-row' }, h('span', {}, label), h('span', { class: 'value' }, value));
const button = (label, onclick, cls = '') => h('button', { type: 'button', class: `list-btn ${cls}`, onclick }, label);
const group = (title, ...children) => h('section', { class: 'group' }, h('h2', {}, title), h('div', { class: 'card' }, children));

export function settingsView() {
  const storage = h('div', {}, row('Songs', '…'));
  const offline = h('div', {});
  const errors = h('div', {});

  const update = async () => {
    const [est, kept, off] = await Promise.all([
      navigator.storage?.estimate?.().catch(() => null) ?? null,
      navigator.storage?.persisted?.().catch(() => false) ?? false, offlineState()]);
    storage.replaceChildren(
      row('Songs', `${plural(library.size, 'song')}, ${formatBytes(library.totalBytes())}`),
      row('Space this app may still use', est?.quota ? formatBytes(est.quota - est.usage) : 'unknown'),
      row('Protected from automatic cleanup', kept ? 'Yes' : 'Not yet'));
    offline.replaceChildren(row('Works without internet', off.ready ? 'Yes' : 'Not yet'), row('App version', off.version ?? 'unknown'));
    const list = readErrors().slice(-8).reverse();
    errors.replaceChildren(...(list.length ? list.map((e) => h('div', { class: 'log' }, h('span', { class: 'sub' }, `${new Date(e.at).toLocaleString()} · ${e.where}`), h('span', {}, e.message)))
      : [h('div', { class: 'log sub' }, 'No problems recorded.')]));
  };

  const backup = () => attempt(async () => {
    const name = `player-backup-${new Date().toISOString().slice(0, 10)}.json`;
    const file = new File([JSON.stringify(library.exportData())], name, { type: 'application/json' });
    if (navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file] }); return; } catch (err) { if (err.name === 'AbortError') return; }
    }
    const url = URL.createObjectURL(file);
    h('a', { href: url, download: name }).click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }, 'The backup could not be saved.');

  const restore = () => {
    const input = h('input', { type: 'file', accept: '.json,application/json', class: 'offscreen', 'data-restore': true });
    document.querySelectorAll('input[data-restore]').forEach((el) => el.remove());
    document.body.append(input);
    input.addEventListener('cancel', () => input.remove());
    input.addEventListener('change', () => attempt(async () => {
      const file = input.files[0];
      input.remove();
      if (!file) return;
      let data;
      try { data = JSON.parse(await file.text()); } catch { throw new Error('This file is not a player backup.'); }
      const r = await library.importData(data);
      toast(`${plural(r.restored, 'song')} and ${plural(r.playlists, 'playlist')} restored.${r.missing ? ` ${plural(r.missing, 'song')} not in this library: import the audio, then restore again.` : ''}`);
    }, 'The backup could not be restored.'));
    input.click();
  };

  const eraseAll = async () => {
    if (!library.size && !library.playlists().length) { toast('The library is already empty.'); return; }
    if (!await confirmSheet('Delete everything?', 'All imported songs, playlists, favorites and history in this app will be deleted. This cannot be undone.', 'Delete all', { danger: true })) return;
    await attempt(async () => {
      for (const p of library.playlists()) await library.deletePlaylist(p.id);
      await library.remove(library.all().map((t) => t.id));
      await db.delete('kv', 'queue');
      prefs.set('query', '');
      toast('Everything was deleted.');
    });
  };

  const body = h('div', { class: 'scroll' },
    group('Music', button('Import music', pickAndImport), button('Free albums to download', () => { location.hash = '#/free'; }), storage),
    group('Backup', h('p', { class: 'note' }, 'Saves playlists, favorites, history and edited details. Audio is not included, so keep your original files.'),
      button('Save backup', backup), button('Restore backup', restore)),
    group('This device', offline,
      button('Check for app update', () => attempt(async () => toast(await checkForUpdate()), 'The update check failed.')),
      button('Check this device', () => openCheck()),
      button('Fix silent playback', () => { player.resetAudio(); toast('The audio player was restarted.'); })),
    group('Problem log', errors,
      button('Copy report', () => attempt(async () => {
        // iOS only allows copying during the tap, so the text is handed over as a promise.
        const text = deviceReport().then((t) => new Blob([t], { type: 'text/plain' }));
        await navigator.clipboard.write([new ClipboardItem({ 'text/plain': text })]);
        toast('Copied');
      }, 'Copying failed.')),
      button('Clear log', () => { clearErrors(); update(); })),
    group('Danger zone', button('Delete all music and data', eraseAll, 'danger')));
  const off = [library.on('change', update), library.on('playlists', update)];
  const again = () => { if (!document.hidden) update(); };
  document.addEventListener('visibilitychange', again);
  // Fires when the first download for offline use is complete.
  navigator.serviceWorker?.addEventListener('controllerchange', again);
  update();
  return { el: page('Settings', null, body), scroller: body, destroy() { off.forEach((f) => f()); document.removeEventListener('visibilitychange', again); navigator.serviceWorker?.removeEventListener('controllerchange', again); } };
}
