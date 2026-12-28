import { h, icon } from './dom.js';
import { albumsView, artistsView, groupView, songsView } from './views/library.js';
import { freeAlbumsView, searchView } from './views/search.js';
import { favoritesView, playlistsView, playlistView, recentView } from './views/playlists.js';
import { settingsView } from './views/settings.js';
import { reportError } from '../core/events.js';

const ROUTES = [
  [/^\/library\/songs$/, songsView, 'library'], [/^\/library\/albums$/, albumsView, 'library'], [/^\/library\/artists$/, artistsView, 'library'],
  [/^\/album\/(.+)$/, (k) => groupView('album', k), 'library'], [/^\/artist\/(.+)$/, (k) => groupView('artist', k), 'library'],
  [/^\/playlists$/, playlistsView, 'playlists'], [/^\/playlist\/(.+)$/, playlistView, 'playlists'],
  [/^\/favorites$/, favoritesView, 'playlists'], [/^\/recent$/, recentView, 'playlists'],
  [/^\/search$/, searchView, 'search'], [/^\/free$/, freeAlbumsView, 'settings'], [/^\/settings$/, settingsView, 'settings'],
];
const TABS = [['library', '#/library/songs', 'note', 'Library'], ['playlists', '#/playlists', 'list', 'Playlists'],
  ['search', '#/search', 'search', 'Search'], ['settings', '#/settings', 'gear', 'Settings']];

export function startRouter(host, tabs) {
  let current = null;
  let path = null;
  const scroll = new Map();
  tabs.replaceChildren(...TABS.map(([id, href, ic, label]) => h('a', { href, 'data-tab': id }, icon(ic), h('span', {}, label))));

  const show = () => {
    const next = location.hash.slice(1);
    const hit = ROUTES.map(([re, make, tab]) => [next.match(re), make, tab]).find(([m]) => m);
    if (!hit) { location.replace('#/library/songs'); return; }
    if (current?.scroller) scroll.set(path, current.scroller.scrollTop);
    current?.destroy?.();
    path = next;
    const [match, make, tab] = hit;
    try { current = make(...match.slice(1).map(decodeURIComponent)); } catch (err) {
      reportError(err, 'view');
      current = { el: h('div', { class: 'empty' }, h('h2', {}, 'This page could not be shown')) };
    }
    host.replaceChildren(current.el);
    if (current.scroller) current.scroller.scrollTop = scroll.get(path) ?? 0;
    for (const a of tabs.children) {
      if (a.dataset.tab === tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    }
  };
  addEventListener('hashchange', show);
  show();
}
