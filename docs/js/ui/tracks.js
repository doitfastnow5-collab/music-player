import { h, icon, iconButton } from './dom.js';
import { VirtualList } from './virtuallist.js';
import { actionSheet, attempt, confirmSheet, promptSheet, toast } from './overlay.js';
import { editTrack } from './edittrack.js';
import { library, player } from '../app.js';
import { formatTime, plural } from '../core/util.js';

/** Artwork box; shows a note until (or unless) a picture is available. */
export function cover(artId, { size = 'thumb', className = 'cover' } = {}) {
  const box = h('div', { class: className }, icon('note'));
  if (!artId) return box;
  const show = (url) => {
    if (!url) return;
    const img = h('img', { src: url, alt: '', draggable: 'false' });
    img.addEventListener('error', () => box.replaceChildren(icon('note')), { once: true });
    box.replaceChildren(img);
  };
  const ready = library.peekArt(artId, size);
  if (ready) show(ready); else library.artURL(artId, size).then(show);
  return box;
}

export function trackRow(track, { onPlay, onMore, onLike = null, drag = false, playing = track.id === player.track?.id, cls = '' }) {
  const sub = [track.artist || 'Unknown artist', track.album, track.remote && !track.size && library.isKept(track.id) ? 'Online' : ''].filter(Boolean).join(' · ');
  return h('div', { class: `track ${playing ? 'current' : ''} ${cls}` },
    h('button', { type: 'button', class: 'track-main', onclick: onPlay },
      cover(track.artId),
      h('span', { class: 'track-text' },
        h('span', { class: 'title', dir: 'auto' }, track.title),
        h('span', { class: 'sub', dir: 'auto' }, sub)),
      h('span', { class: 'time' }, track.favorite && !onLike ? icon('heartfull') : null, track.duration ? formatTime(track.duration) : '')),
    onLike ? iconButton(track.favorite ? 'heartfull' : 'heart', track.favorite ? 'Remove from favorites' : 'Add to favorites', onLike, { class: track.favorite ? 'icon-btn on' : 'icon-btn' }) : null,
    onMore ? iconButton('more', `More options for ${track.title}`, onMore) : null,
    drag ? h('span', { class: 'grip', 'data-drag': true, 'aria-hidden': 'true' }, icon('drag')) : null);
}

/** A list of songs. Tapping one plays the list from there. `getTracks` is read again on every change. */
export function trackList({ getTracks, header, empty, playlistId = null }) {
  let ids = [];
  const list = new VirtualList({
    header, empty,
    onMove: playlistId ? (from, to) => attempt(() => library.moveInPlaylist(playlistId, from, to)) : null,
    render: (t, i) => trackRow(t, {
      drag: !!playlistId,
      onPlay: () => { if (t.id === player.track?.id) player.toggle(); else player.playTracks(ids, i, {}); },
      onMore: () => trackMenu(t, { playlistId }),
    }),
  });
  const update = () => {
    const tracks = getTracks();
    ids = tracks.map((t) => t.id);
    list.setItems(tracks);
  };
  let shown = player.track?.id;
  const off = [
    library.on('change', update),
    playlistId ? library.on('playlists', update) : () => {},
    player.on('track', () => { if (player.track?.id !== shown) { shown = player.track?.id; list.refresh(); } }),
  ];
  update();
  return { list, el: list.el, update, ids: () => ids, destroy() { off.forEach((f) => f()); list.destroy(); } };
}

/** Play and Shuffle buttons above a list. */
export function playButtons(getIds) {
  return h('div', { class: 'row-buttons' },
    h('button', { type: 'button', class: 'btn primary', onclick: () => player.playTracks(getIds(), 0, { shuffle: false }) }, icon('play'), 'Play'),
    h('button', { type: 'button', class: 'btn', onclick: () => {
      const ids = getIds();
      player.playTracks(ids, Math.floor(Math.random() * ids.length), { shuffle: true });
    } }, icon('shuffle'), 'Shuffle'));
}

export function trackMenu(track, { playlistId = null, queueIndex = null } = {}) {
  const t = library.get(track.id);
  if (!t) return undefined;
  const kept = library.isKept(t.id);
  return actionSheet(t.title, [
    queueIndex === null && { label: 'Play next', icon: 'next', run: () => { player.playNext([t.id]); toast('Plays next'); } },
    queueIndex === null && { label: 'Add to queue', icon: 'queue', run: () => { player.addToQueue([t.id]); toast('Added to queue'); } },
    queueIndex !== null && { label: 'Remove from queue', icon: 'close', run: () => player.removeFromQueue(queueIndex) },
    { label: t.favorite ? 'Remove from favorites' : 'Add to favorites', icon: t.favorite ? 'heartfull' : 'heart', run: () => attempt(() => library.toggleFavorite(t.id)) },
    { label: 'Add to playlist', icon: 'plus', run: () => addToPlaylist([t.id]) },
    !kept && { label: 'Add to library', icon: 'note', run: () => attempt(async () => { await library.keep([t.id]); toast('Added to library'); }) },
    playlistId && { label: 'Remove from this playlist', icon: 'close', run: () => attempt(() => library.removeFromPlaylist(playlistId, t.id)) },
    kept && { label: 'Edit details', icon: 'list', run: () => editTrack(t.id) },
    kept && { label: 'Delete from library', icon: 'close', danger: true, run: () => deleteTracks([t.id], `“${t.title}”`) },
  ]);
}

export async function deleteTracks(ids, name) {
  if (await confirmSheet('Delete from library?', `${name} and its audio will be removed from this app. The original file in the Files app is not touched.`, 'Delete', { danger: true })) {
    await attempt(() => library.remove(ids), 'It could not be deleted.');
  }
}

export function addToPlaylist(ids) {
  const add = (p) => attempt(async () => {
    const n = await library.addToPlaylist(p.id, ids);
    toast(n ? `Added to “${p.name}”` : `Already in “${p.name}”`);
  });
  return actionSheet('Add to playlist', [
    { label: 'New playlist', icon: 'plus', run: () => newPlaylist(ids) },
    ...library.playlists().map((p) => ({ label: `${p.name} (${plural(p.trackIds.length, 'song')})`, icon: 'list', run: () => add(p) })),
  ]);
}

export async function newPlaylist(ids = []) {
  const name = await promptSheet('New playlist', { label: 'Playlist name', ok: 'Create' });
  if (!name) return null;
  return attempt(() => library.createPlaylist(name, ids));
}
