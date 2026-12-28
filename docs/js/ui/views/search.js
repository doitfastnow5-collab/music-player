import { h, icon, iconButton } from '../dom.js';
import { VirtualList } from '../virtuallist.js';
import { cover, playButtons, trackList, trackMenu, trackRow } from '../tracks.js';
import { attempt, openDialog } from '../overlay.js';
import { pickAndImport } from '../importui.js';
import { emptyState, page } from './library.js';
import { library, player, prefs } from '../../app.js';
import { debounce, plural } from '../../core/util.js';
import { reportError } from '../../core/events.js';
import { openShow, searchShows, searchSongs } from '../../online/catalog.js';
import { albums, searchPicks } from '../../online/picks.js';

// Kept while the app is open, so coming back to the search shows the same results at once.
let online = { query: '', songs: null, shows: null };

const head = (id, title, sub = '') => ({ id: `head:${id}`, kind: 'head', title, sub });

/** One search field for the library, albums that artists give away, and free music online. */
export function searchView() {
  let ids = { mine: [], songs: [] };
  let busy = null;
  const input = h('input', { type: 'search', placeholder: 'Songs, artists, concerts', 'aria-label': 'Search music', dir: 'auto',
    autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', enterkeyhint: 'search', value: prefs.get('query', '') });
  const song = (group) => (row) => {
    const t = library.get(row.id) ?? row;
    return trackRow(t, {
      onPlay: () => { input.blur(); if (t.id === player.track?.id) player.toggle(); else player.playTracks(ids[group], ids[group].indexOf(t.id)); },
      onLike: group === 'songs' ? () => attempt(() => library.toggleFavorite(t.id)) : null,
      onMore: () => trackMenu(t),
    });
  };
  const RENDER = {
    head: (x) => h('div', { class: 'list-head' }, h('h2', {}, x.title), x.sub ? h('span', { class: 'sub' }, x.sub) : null),
    mine: song('mine'), song: song('songs'),
    pick: (x) => line(x.title, `${x.artist} · Free download`, null, () => openPick(x.album)),
    album: (x) => line(x.title, `${x.artist} · \u2066${plural(x.songs.length, 'song')}\u2069`, null, () => openPick(x)),
    show: (x) => h('div', { class: 'track' }, h('a', { class: 'track-main', href: `#/show/${encodeURIComponent(x.key)}` }, cover(x.art), names(x.title, x.artist), icon('right'))),
  };
  const list = new VirtualList({ render: (x) => RENDER[x.kind](x) });

  const draw = () => {
    const q = input.value.trim();
    const items = [];
    const section = (id, title, kind, rows, sub) => { if (rows.length || sub) items.push(head(id, title, sub), ...rows.map((r) => ({ ...r, kind }))); };
    if (!q) {
      ids = { mine: [], songs: [] };
      section('free', 'Free albums', 'album', albums, 'Given away by the artists');
    } else {
      const mine = library.search(q);
      const fresh = online.query === q;
      const songs = (fresh && Array.isArray(online.songs) ? online.songs : []).filter((t) => !library.isKept(t.id));
      const state = (part) => (!fresh || part === null ? 'Searching…' : typeof part === 'string' ? part : part.length ? '' : 'Nothing found');
      ids = { mine: mine.map((t) => t.id), songs: songs.map((t) => t.id) };
      section('mine', 'Your library', 'mine', mine);
      section('picks', 'Free from the artists', 'pick', searchPicks(q));
      section('songs', 'Play online', 'song', songs, state(online.songs));
      section('shows', 'Concerts and albums', 'show', fresh && Array.isArray(online.shows) ? online.shows : [], state(online.shows));
    }
    list.setItems(items);
  };

  const ask = async () => {
    const q = input.value.trim();
    busy?.abort();
    if (!q || (online.query === q && Array.isArray(online.songs) && Array.isArray(online.shows))) return;
    const run = (busy = new AbortController());
    online = { query: q, songs: null, shows: null };
    const get = async (part, search) => {
      let found;
      try { found = await search(q, run.signal); } catch (err) {
        if (run.signal.aborted) return;
        reportError(err, `search:${part}`);
        found = navigator.onLine === false ? 'No internet connection' : 'Not available right now';
      }
      if (run.signal.aborted) return;
      if (part === 'songs' && Array.isArray(found)) library.visit(found);
      online[part] = found;
      draw();
    };
    get('songs', searchSongs);
    get('shows', searchShows);
  };
  const later = debounce(ask, 450);
  input.addEventListener('input', () => { prefs.set('query', input.value); draw(); list.el.scrollTop = 0; later(); });
  const form = h('form', { class: 'search', role: 'search', onsubmit: (e) => { e.preventDefault(); input.blur(); later.flush(); } }, icon('search'), input);
  const off = [library.on('change', draw), player.on('track', () => list.refresh())];
  draw();
  ask();
  return { el: page('Search', null, [form, list.el]), scroller: list.el, destroy() { busy?.abort(); off.forEach((f) => f()); list.destroy(); } };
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

/** One concert or album from the Internet Archive. */
export function showView(item) {
  const back = '#/search';
  const stop = new AbortController();
  const heading = h('span', {}, 'Loading…');
  const body = h('div', { class: 'scroll' }, emptyState('Loading', 'Getting the list of songs.'));
  const el = page('', null, body, { back });
  el.querySelector('h1').replaceChildren(heading);
  let view = null;
  openShow(item, stop.signal).then((show) => {
    if (stop.signal.aborted) return;
    heading.textContent = show.title;
    library.visit(show.tracks);
    const all = show.tracks.map((t) => t.id);
    const header = h('div', { class: 'head-pad hero' }, cover(show.art, { size: 'full', className: 'cover hero-cover' }),
      h('div', { class: 'sub', dir: 'auto' }, [show.artist, plural(all.length, 'song')].filter(Boolean).join(' · ')), playButtons(() => all),
      h('button', { type: 'button', class: 'link', onclick: (e) => attempt(async () => { await library.keep(all); e.target.textContent = 'In your library'; e.target.disabled = true; }) }, 'Add all to library'));
    view = trackList({ getTracks: () => all.map((id) => library.get(id)).filter(Boolean), header, empty: emptyState('No songs', 'This recording has no playable files.') });
    body.replaceWith(view.el);
  }).catch((err) => {
    if (stop.signal.aborted) return;
    reportError(err, 'show');
    heading.textContent = 'Not available';
    body.replaceChildren(emptyState('This could not be opened', navigator.onLine === false ? 'There is no internet connection.' : err.message));
  });
  return { el, destroy() { stop.abort(); view?.destroy(); } };
}
