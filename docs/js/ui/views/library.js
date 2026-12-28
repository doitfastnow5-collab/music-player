import { h, icon, iconButton } from '../dom.js';
import { VirtualList } from '../virtuallist.js';
import { cover, playButtons, trackList } from '../tracks.js';
import { actionSheet } from '../overlay.js';
import { pickAndImport } from '../importui.js';
import { library, prefs } from '../../app.js';
import { plural } from '../../core/util.js';

export const importButton = () => iconButton('plus', 'Import music', pickAndImport);

export const emptyState = (title, text, action) => h('div', { class: 'empty' }, icon('note'), h('h2', {}, title), h('p', {}, text), action);

const noMusic = () => emptyState('No music yet', 'Search for free music, or import songs or a ZIP of an album from the Files app.',
  h('div', { class: 'row-buttons' }, h('a', { class: 'btn primary', href: '#/search' }, 'Search music'), h('button', { type: 'button', class: 'btn', onclick: pickAndImport }, 'Import music')));

export function page(title, actions, body, { back = null } = {}) {
  return h('section', { class: 'page' },
    h('header', { class: 'page-head' }, back ? h('a', { class: 'icon-btn', href: back, 'aria-label': 'Back' }, icon('back')) : null,
      h('h1', { dir: 'auto' }, title), actions),
    body);
}

const segments = (active) => h('div', { class: 'segments', role: 'group', 'aria-label': 'Show' },
  ['songs', 'albums', 'artists'].map((s) => h('a', { href: `#/library/${s}`, 'aria-current': s === active ? 'page' : null }, s[0].toUpperCase() + s.slice(1))));

const SORTS = { title: 'Title', artist: 'Artist', added: 'Recently added' };

export function songsView() {
  const count = h('span', { class: 'sub' });
  const sortBtn = h('button', { type: 'button', class: 'link', onclick: () => actionSheet('Sort songs by', Object.entries(SORTS).map(([k, label]) => ({
    label, checked: prefs.get('sort', 'title') === k, run: () => { prefs.set('sort', k); refresh(); view.update(); },
  }))) });
  const tools = h('div', {}, playButtons(() => view.ids()), h('div', { class: 'list-info' }, count, sortBtn));
  const header = h('div', { class: 'head-pad' }, segments('songs'), tools);
  const refresh = () => {
    tools.hidden = !library.size;
    count.textContent = plural(library.size, 'song');
    sortBtn.textContent = `Sort: ${SORTS[prefs.get('sort', 'title')]}`;
  };
  const off = library.on('change', refresh);
  refresh();
  const view = trackList({ getTracks: () => library.sorted(prefs.get('sort', 'title')), header, empty: noMusic() });
  return { el: page('Library', importButton(), view.el), scroller: view.el, destroy() { off(); view.destroy(); } };
}

function groupsView(kind) {
  const read = () => (kind === 'albums' ? library.albums() : library.artists());
  const one = kind === 'albums' ? 'album' : 'artist';
  const empty = h('div', {});
  const list = new VirtualList({
    rowHeight: 72, header: h('div', { class: 'head-pad' }, segments(kind)),
    empty,
    render: (g) => h('div', { class: 'track' }, h('a', { class: 'track-main', href: `#/${one}/${encodeURIComponent(g.key)}` },
      cover(g.artId), h('span', { class: 'track-text' }, h('span', { class: 'title', dir: 'auto' }, g.name),
        h('span', { class: 'sub', dir: 'auto' }, [g.sub, plural(g.tracks.length, 'song')].filter(Boolean).join(' · '))), icon('right'))),
  });
  const update = () => {
    empty.replaceChildren(library.size ? emptyState(`No ${kind}`, `Your songs have no ${one} information. You can add it with “Edit details”.`) : noMusic());
    list.setItems(read());
  };
  const off = library.on('change', update);
  update();
  return { el: page('Library', importButton(), list.el), scroller: list.el, destroy() { off(); list.destroy(); } };
}
export const albumsView = () => groupsView('albums');
export const artistsView = () => groupsView('artists');

export function groupView(kind, key) {
  const find = () => (kind === 'album' ? library.albums() : library.artists()).find((g) => g.key === key);
  const g = find();
  const back = `#/library/${kind}s`;
  if (!g) return { el: page('Not found', null, emptyState('Nothing here', `This ${kind} is no longer in your library.`), { back }) };
  const header = h('div', { class: 'head-pad hero' }, kind === 'album' ? cover(g.artId, { size: 'full', className: 'cover hero-cover' }) : null,
    h('div', { class: 'sub', dir: 'auto' }, [g.sub, plural(g.tracks.length, 'song')].filter(Boolean).join(' · ')), playButtons(() => view.ids()));
  const view = trackList({ getTracks: () => find()?.tracks ?? [], header, empty: emptyState('Nothing here', 'These songs were removed.') });
  return { el: page(g.name, null, view.el, { back }), scroller: view.el, destroy: view.destroy };
}
