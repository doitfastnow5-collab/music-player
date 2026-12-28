import { h, icon } from '../dom.js';
import { VirtualList } from '../virtuallist.js';
import { cover, trackMenu, trackRow } from '../tracks.js';
import { attempt, openDialog } from '../overlay.js';
import { pickAndImport } from '../importui.js';
import { page } from './library.js';
import { library, player, prefs } from '../../app.js';
import { debounce, plural } from '../../core/util.js';
import { reportError } from '../../core/events.js';
import { popularSongs, searchLive, searchSongs, startLive } from '../../online/catalog.js';
import { albums } from '../../online/picks.js';

// Kept while the app is open, so coming back to the search shows the same results at once.
let online = { query: null, songs: null, live: null, order: [] };

const head = (id, title, sub = '') => ({ id: `head:${id}`, kind: 'head', title, sub });

/** One search field for the library and free music online. Every row is a song: a tap plays it. */
export function searchView() {
  let ids = { mine: [], songs: [], live: [] };
  let busy = null;
  const input = h('input', { type: 'search', placeholder: 'Song or artist', 'aria-label': 'Search music', dir: 'auto',
    autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', enterkeyhint: 'search', value: prefs.get('query', '') });
  const list = new VirtualList({ render: (row) => {
    if (row.kind === 'head') return h('div', { class: 'list-head' }, h('h2', {}, row.title), row.sub ? h('span', { class: 'sub' }, row.sub) : null);
    if (row.kind === 'note') return h('p', { class: 'list-note' }, row.title);
    const t = library.get(row.id) ?? row;
    return trackRow(t, {
      onPlay: () => { input.blur(); if (t.id === player.track?.id) player.toggle(); else player.playTracks(ids[row.kind], ids[row.kind].indexOf(t.id)); },
      onLike: () => attempt(() => library.toggleFavorite(t.id)),
      onMore: () => trackMenu(t),
    });
  } });

  const draw = () => {
    const q = input.value.trim();
    const items = [];
    const mine = q ? library.search(q) : [];
    const shown = new Set(mine.map((t) => t.id));
    const fresh = online.query === q;
    const found = (part) => (fresh && Array.isArray(online[part]) ? online[part].filter((t) => !shown.has(t.id)) : []);
    const rows = { mine, live: found('live'), songs: found('songs') };
    const titles = { mine: 'Your library', live: q ? 'Live songs' : 'Try these', songs: q ? 'Songs' : 'Popular now' };
    for (const part of ['mine', ...online.order]) {
      ids[part] = rows[part].map((t) => t.id);
      if (rows[part].length) items.push(head(part, titles[part]), ...rows[part].map((t) => ({ ...t, kind: part })));
    }
    const waiting = !fresh || online.live === null || online.songs === null;
    if (waiting) items.push(head('wait', '', 'Searching…'));
    else if (!items.length) {
      const failed = [online.live, online.songs].find((x) => typeof x === 'string');
      items.push({ id: 'note', kind: 'note', title: failed ?? 'No free song was found. Songs by most well-known artists are not free.' });
    }
    list.setItems(items);
  };

  const ask = async () => {
    const q = input.value.trim();
    if (online.query === q && Array.isArray(online.songs) && Array.isArray(online.live)) return;
    busy?.abort();
    const run = (busy = new AbortController());
    online = { query: q, songs: null, live: null, order: [] };
    const get = async (part, search) => {
      let result;
      try { result = await search(); } catch (err) {
        if (run.signal.aborted) return;
        reportError(err, `search:${part}`);
        result = navigator.onLine === false ? 'There is no internet connection.' : 'The search is not available right now. Try again in a moment.';
      }
      if (run.signal.aborted) return;
      if (Array.isArray(result)) library.visit(result);
      online[part] = result;
      online.order.push(part); // later results go below, so no row moves under the finger
      draw();
    };
    get('live', () => (q ? searchLive(q, run.signal) : startLive(run.signal)));
    get('songs', () => (q ? searchSongs(q, run.signal) : popularSongs(run.signal)));
  };
  const later = debounce(ask, 450);
  input.addEventListener('input', () => { prefs.set('query', input.value); draw(); list.el.scrollTop = 0; later(); });
  const form = h('form', { class: 'search', role: 'search', onsubmit: (e) => { e.preventDefault(); input.blur(); later.flush(); } }, icon('search'), input);
  const off = [library.on('change', draw), player.on('track', () => list.refresh())];
  ask();
  draw();
  return { el: page('Search', null, [form, list.el]), scroller: list.el, destroy() {
    busy?.abort();
    if (online.live === null || online.songs === null) online = { query: null, songs: null, live: null, order: [] };
    off.forEach((f) => f());
    list.destroy();
  } };
}

/** Albums that can only be downloaded from the artists' own pages. Kept apart from the search on purpose. */
export function freeAlbumsView() {
  const list = new VirtualList({ render: (x) => line(x.title, `${x.artist} · \u2066${plural(x.songs.length, 'song')}\u2069`, null, () => openPick(x)) });
  list.setItems(albums);
  return { el: page('Free albums to download', null, list.el, { back: '#/settings' }), scroller: list.el, destroy: () => list.destroy() };
}

const names = (title, sub) => h('span', { class: 'track-text' }, h('span', { class: 'title', dir: 'auto' }, title), h('span', { class: 'sub', dir: 'auto' }, sub));
const line = (title, sub, art, onclick) => h('div', { class: 'track' }, h('button', { type: 'button', class: 'track-main', onclick }, cover(art), names(title, sub), icon('right')));

const HOW = {
  email: 'Tap “Free download” and enter your email. The link arrives by email; choose MP3.',
  zero: 'Tap “Buy Digital Album”, enter 0 as the price, and choose MP3.',
  page: 'Use the download link on the page.',
};

/** An album given away on its own page: listen here with the official player, or get the files. */
function openPick(album) {
  if (album.embed) player.pause();
  const { closed } = openDialog((close) => [
    h('h2', { dir: 'auto' }, album.title), h('p', { class: 'sub', dir: 'auto' }, album.artist),
    album.embed ? h('iframe', { class: 'embed', title: 'Bandcamp player', allow: 'autoplay',
      src: `https://bandcamp.com/EmbeddedPlayer/album=${album.embed}/size=large/bgcol=ffffff/linkcol=0b5fd7/artwork=small/transparent=true/` })
      : h('ol', { class: 'pick-songs' }, album.songs.map((s) => h('li', { dir: 'auto' }, `${s.title} · ${s.artist}`))),
    h('p', {}, `To like these songs and add them to playlists, bring them into your library. ${HOW[album.how]} Then come back and import the ZIP.`),
    h('div', { class: 'row-buttons' },
      h('a', { class: 'btn primary', href: album.page, target: '_blank', rel: 'noopener noreferrer' }, 'Get it free'),
      h('button', { type: 'button', class: 'btn', onclick: () => { close(); pickAndImport(); } }, 'Import ZIP')),
    h('button', { type: 'button', class: 'sheet-cancel', onclick: () => close() }, 'Close'),
  ], { className: 'sheet form', label: album.title });
  return closed;
}
