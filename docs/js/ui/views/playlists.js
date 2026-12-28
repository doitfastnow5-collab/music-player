import { h, icon, iconButton } from '../dom.js';
import { VirtualList } from '../virtuallist.js';
import { addToPlaylist, cover, newPlaylist, playButtons, trackList } from '../tracks.js';
import { actionSheet, attempt, confirmSheet, openDialog, promptSheet, toast } from '../overlay.js';
import { emptyState, page } from './library.js';
import { library, player } from '../../app.js';
import { plural } from '../../core/util.js';

export function playlistsView() {
  const open = (id) => { location.hash = `#/playlist/${id}`; };
  const create = async () => { const p = await newPlaylist(); if (p) open(p.id); };
  const link = (href, art, title, sub) => h('div', { class: 'track' }, h('a', { class: 'track-main', href }, art,
    h('span', { class: 'track-text' }, h('span', { class: 'title', dir: 'auto' }, title), h('span', { class: 'sub' }, sub)), icon('right')));
  const smart = h('div', {});
  const list = new VirtualList({
    rowHeight: 72, header: smart,
    empty: h('div', { class: 'empty small' }, h('p', {}, 'You have no playlists yet.'),
      h('button', { type: 'button', class: 'btn', onclick: create }, 'New playlist')),
    render: (p) => link(`#/playlist/${p.id}`, cover(p.trackIds.map((id) => library.get(id)?.artId).find(Boolean)), p.name, plural(p.trackIds.length, 'song')),
  });
  const tile = (name) => h('div', { class: 'cover tile' }, icon(name));
  const update = () => {
    smart.replaceChildren(
      link('#/favorites', tile('heartfull'), 'Favorites', plural(library.favorites().length, 'song')),
      link('#/recent', tile('clock'), 'Recently played', plural(library.recent().length, 'song')));
    list.setItems(library.playlists());
  };
  const off = [library.on('change', update), library.on('playlists', update)];
  update();
  return { el: page('Playlists', iconButton('plus', 'New playlist', create), list.el), scroller: list.el, destroy() { off.forEach((f) => f()); list.destroy(); } };
}

function smartView({ title, getTracks, empty, action }) {
  const buttons = playButtons(() => view.ids());
  const header = h('div', { class: 'head-pad' }, buttons);
  const sync = () => { header.hidden = !getTracks().length; };
  const off = library.on('change', sync);
  sync();
  const view = trackList({ getTracks, header, empty });
  return { el: page(title, action, view.el, { back: '#/playlists' }), scroller: view.el, destroy() { off(); view.destroy(); } };
}

export const favoritesView = () => smartView({
  title: 'Favorites', getTracks: () => library.favorites(),
  empty: emptyState('No favorites yet', 'Tap the heart in the player, or choose “Add to favorites” in a song’s menu.'),
});

export const recentView = () => smartView({
  title: 'Recently played', getTracks: () => library.recent(),
  empty: emptyState('Nothing played yet', 'Songs appear here after about 10 seconds of listening.'),
  action: iconButton('more', 'History options', () => actionSheet('Recently played', [
    { label: 'Clear history', icon: 'close', danger: true, run: async () => {
      if (await confirmSheet('Clear history?', 'Your songs stay in the library.', 'Clear', { danger: true })) attempt(() => library.clearHistory());
    } }])),
});

export function playlistView(id) {
  const get = () => library.playlist(id);
  if (!get()) return { el: page('Not found', null, emptyState('Nothing here', 'This playlist was deleted.'), { back: '#/playlists' }) };
  const menu = () => actionSheet(get().name, [
    { label: 'Add songs', icon: 'plus', run: () => pickSongs(id) },
    get().trackIds.length > 0 && { label: 'Add all to queue', icon: 'queue', run: () => { player.addToQueue(get().trackIds); toast('Added to queue'); } },
    get().trackIds.length > 0 && { label: 'Copy to another playlist', icon: 'list', run: () => addToPlaylist(get().trackIds) },
    { label: 'Rename', icon: 'list', run: async () => {
      const name = await promptSheet('Rename playlist', { value: get().name, label: 'Playlist name' });
      if (name) await attempt(() => library.renamePlaylist(id, name));
    } },
    { label: 'Delete playlist', icon: 'close', danger: true, run: async () => {
      if (!await confirmSheet('Delete playlist?', 'The songs stay in your library.', 'Delete', { danger: true })) return;
      await attempt(async () => { await library.deletePlaylist(id); location.replace('#/playlists'); });
    } },
  ]);
  const tracks = () => (get()?.trackIds ?? []).map((t) => library.get(t)).filter(Boolean);
  const count = h('span', { class: 'sub' });
  const header = h('div', { class: 'head-pad' }, playButtons(() => view.ids()),
    h('div', { class: 'list-info' }, count, h('button', { type: 'button', class: 'link', onclick: () => pickSongs(id) }, 'Add songs')));
  const view = trackList({
    getTracks: tracks, header, playlistId: id,
    empty: emptyState('This playlist is empty', library.size ? 'Add songs from your library.' : 'Import music first, then add it here.',
      library.size ? h('button', { type: 'button', class: 'btn primary', onclick: () => pickSongs(id) }, 'Add songs') : null),
  });
  const el = page(get().name, iconButton('more', 'Playlist options', menu), view.el, { back: '#/playlists' });
  const sync = () => {
    if (!get()) return;
    el.querySelector('h1').textContent = get().name;
    header.hidden = !get().trackIds.length;
    count.textContent = plural(get().trackIds.length, 'song');
  };
  const off = library.on('playlists', sync);
  sync();
  return { el, scroller: view.el, destroy() { off(); view.destroy(); } };
}

/** Lets the user tick songs from the library to add them to a playlist. */
function pickSongs(id) {
  const have = new Set(library.playlist(id).trackIds);
  const chosen = new Set();
  const search = h('input', { type: 'search', placeholder: 'Search your library', 'aria-label': 'Search your library', dir: 'auto', autocomplete: 'off' });
  const done = h('button', { type: 'button', class: 'btn primary', disabled: true }, 'Add');
  const list = new VirtualList({
    empty: h('div', { class: 'empty small' }, h('p', {}, 'No songs to add.')),
    render: (t) => {
      const row = h('button', { type: 'button', class: 'track pick', role: 'checkbox', 'aria-checked': String(chosen.has(t.id)), onclick: () => {
        if (!chosen.delete(t.id)) chosen.add(t.id);
        row.setAttribute('aria-checked', String(chosen.has(t.id)));
        done.disabled = !chosen.size;
        done.textContent = chosen.size ? `Add ${plural(chosen.size, 'song')}` : 'Add';
      } }, cover(t.artId), h('span', { class: 'track-text' }, h('span', { class: 'title', dir: 'auto' }, t.title),
        h('span', { class: 'sub', dir: 'auto' }, t.artist || 'Unknown artist')), h('span', { class: 'tick' }, icon('check')));
      return h('div', {}, row);
    },
  });
  const update = () => list.setItems((search.value.trim() ? library.search(search.value) : library.sorted('title')).filter((t) => !have.has(t.id)));
  search.addEventListener('input', update);
  const { close, closed } = openDialog([
    h('div', { class: 'picker-head' }, h('h2', {}, 'Add songs'), h('button', { type: 'button', class: 'link', onclick: () => close() }, 'Cancel')),
    h('div', { class: 'search' }, icon('search'), search), list.el, h('div', { class: 'picker-foot' }, done),
  ], { className: 'full picker', label: 'Add songs', dismissable: false });
  done.addEventListener('click', () => attempt(async () => {
    const order = library.sorted('title').map((t) => t.id).filter((t) => chosen.has(t));
    await library.addToPlaylist(id, order);
    close();
  }));
  update();
  closed.then(() => list.destroy());
}
