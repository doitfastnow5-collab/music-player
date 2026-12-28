import { h, icon, iconButton, setIcon } from './dom.js';
import { attempt, confirmSheet, openDialog, toast } from './overlay.js';
import { addToPlaylist, cover, trackMenu, trackRow } from './tracks.js';
import { progressBar } from './slider.js';
import { VirtualList } from './virtuallist.js';
import { library, player } from '../app.js';
import { formatTime, plural } from '../core/util.js';

const playLabel = () => (player.playing ? 'Pause' : 'Play');
const playIcon = () => (player.playing ? 'pause' : 'play');

/** The small bar above the tabs. */
export function mountMini(host) {
  const line = h('div', { class: 'mini-fill' });
  const art = h('div', { class: 'mini-art' });
  const title = h('span', { class: 'title', dir: 'auto' });
  const sub = h('span', { class: 'sub', dir: 'auto' });
  const play = iconButton('play', 'Play', () => player.toggle());
  host.append(h('div', { class: 'mini-line' }, line),
    h('button', { type: 'button', class: 'mini-main', 'aria-label': 'Open player', onclick: openNowPlaying }, art, h('span', { class: 'track-text' }, title, sub)),
    iconButton('prev', 'Previous song', () => player.previous()), play, iconButton('next', 'Next song', () => player.next()));
  let shownArt;
  const track = () => {
    const t = player.track;
    host.hidden = !t;
    if (!t) return;
    title.textContent = t.title;
    sub.textContent = t.artist || 'Unknown artist';
    if (shownArt !== `${t.id}${t.artId}`) { shownArt = `${t.id}${t.artId}`; art.replaceChildren(cover(t.artId)); }
    time();
  };
  const time = () => {
    if (!document.hidden) line.style.transform = `scaleX(${player.duration ? Math.min(1, player.position / player.duration) : 0})`;
  };
  player.on('track', track);
  player.on('time', time);
  player.on('state', () => setIcon(play, playIcon(), playLabel()));
  track();
}

let open = null;

/** Full-screen player with progress bar, all controls and the queue. */
export function openNowPlaying() {
  if (open || !player.track) return;
  const art = h('div', { class: 'np-art' });
  const title = h('div', { class: 'np-title', dir: 'auto' });
  const sub = h('div', { class: 'np-sub', dir: 'auto' });
  const now = h('span', {}, '0:00');
  const left = h('span', {}, '--:--');
  const preview = { at: null };
  const bar = progressBar({
    onSeek: (s) => player.seek(s),
    onPreview: (s) => { preview.at = s; time(); },
  });
  const fav = iconButton('heart', 'Add to favorites', () => attempt(() => library.toggleFavorite(player.track.id)));
  const more = iconButton('more', 'More options', () => trackMenu(player.track));
  const shuffle = iconButton('shuffle', 'Shuffle', () => player.setShuffle(!player.queue.shuffle));
  const repeat = iconButton('repeat', 'Repeat', () => player.cycleRepeat());
  const play = iconButton('play', 'Play', () => player.toggle(), { class: 'icon-btn big' });
  const add = h('button', { type: 'button', class: 'btn np-add', onclick: () => addToPlaylist([player.track.id]) }, icon('plus'), 'Add to playlist');
  const queueBtn = iconButton('queue', 'Show queue', () => showQueue(!panel.classList.contains('show-queue')));

  /* queue */
  const count = h('span', { class: 'sub' });
  const clear = h('button', { type: 'button', class: 'link', onclick: async () => {
    if (await confirmSheet('Clear upcoming songs?', 'The current song keeps playing.', 'Clear')) player.clearUpcoming();
  } }, 'Clear');
  const list = new VirtualList({
    onMove: (from, to) => player.moveInQueue(from, to),
    render: (entry, i) => trackRow(player.resolve(entry.trackId) ?? { id: '', title: 'Unavailable', artist: '' }, {
      drag: true, playing: i === player.queue.index, cls: i < player.queue.index ? 'past' : '',
      onPlay: () => { if (i === player.queue.index) player.toggle(); else player.playAt(i); },
      onMore: player.checking ? null : () => trackMenu(player.resolve(entry.trackId), { queueIndex: i }),
    }),
  });
  const queuePane = h('section', { class: 'np-queue', 'aria-label': 'Queue' },
    h('div', { class: 'np-queue-head' }, h('h2', {}, 'Queue'), count, clear), list.el);

  const panel = h('div', { class: 'np' },
    h('header', { class: 'np-head' }, iconButton('down', 'Close player', () => close()), h('span', {}, 'Now playing'), queueBtn),
    h('div', { class: 'np-stage' }, art, queuePane),
    h('div', { class: 'np-info' }, h('div', { class: 'np-names' }, title, sub), fav, more),
    bar.el, h('div', { class: 'np-times' }, now, left),
    h('div', { class: 'np-controls' },
      iconButton('prev', 'Previous song', () => player.previous()),
      iconButton('rewind', 'Back 10 seconds', () => player.seekBy(-10), { class: 'icon-btn mid' }), play,
      iconButton('forward', 'Forward 10 seconds', () => player.seekBy(10), { class: 'icon-btn mid' }),
      iconButton('next', 'Next song', () => player.next())),
    h('div', { class: 'np-modes' }, shuffle, add, repeat));
  const { close, closed } = openDialog([panel], { className: 'full', label: 'Now playing', dismissable: false });
  open = { close };

  const showQueue = (on) => {
    panel.classList.toggle('show-queue', on);
    queueBtn.setAttribute('aria-pressed', String(on));
    queueBtn.setAttribute('aria-label', on ? 'Hide queue' : 'Show queue');
    if (on) { queueNow(); list.scrollToIndex(player.queue.index); }
  };
  const queueNow = () => {
    const { queue } = player;
    if (!queue.length) { close(); return; }
    if (!panel.classList.contains('show-queue')) return;
    const y = list.el.scrollTop;
    list.setItems([...queue.items]);
    list.el.scrollTop = y;
    count.textContent = `${queue.index + 1} of ${plural(queue.length, 'song')}`;
    clear.hidden = queue.index >= queue.length - 1;
  };
  let shownArt;
  let shownId = player.track.id;
  const track = () => {
    const t = player.track;
    if (!t) { close(); return; }
    if (t.id !== shownId) { shownId = t.id; bar.cancel(); }
    title.textContent = t.title;
    sub.textContent = [t.artist || 'Unknown artist', t.album].filter(Boolean).join(' · ');
    if (shownArt !== `${t.id}${t.artId}`) { shownArt = `${t.id}${t.artId}`; art.replaceChildren(cover(t.artId, { size: 'full', className: 'cover large' })); }
    fav.hidden = more.hidden = add.hidden = !library.has(t.id);
    setIcon(fav, t.favorite ? 'heartfull' : 'heart', t.favorite ? 'Remove from favorites' : 'Add to favorites');
    fav.classList.toggle('on', !!t.favorite);
    time();
  };
  const time = () => {
    if (document.hidden) return;
    const { duration } = player;
    const pos = preview.at ?? player.position;
    now.textContent = formatTime(pos);
    left.textContent = duration ? `-${formatTime(Math.max(0, duration - pos))}` : '--:--';
    bar.set(player.position, duration);
  };
  const state = () => { setIcon(play, playIcon(), playLabel()); play.classList.toggle('waiting', player.waiting); };
  const modes = () => {
    const { shuffle: s, repeat: r } = player.queue;
    shuffle.classList.toggle('on', s);
    shuffle.setAttribute('aria-pressed', String(s));
    shuffle.setAttribute('aria-label', s ? 'Shuffle is on' : 'Shuffle is off');
    repeat.classList.toggle('on', r !== 'off');
    setIcon(repeat, r === 'one' ? 'repeat1' : 'repeat', { off: 'Repeat is off', all: 'Repeating all songs', one: 'Repeating this song' }[r]);
  };
  const off = [
    player.on('track', track), player.on('time', time), player.on('duration', time), player.on('state', state),
    player.on('modes', modes), player.on('queue', queueNow), library.on('change', queueNow),
  ];
  const visible = () => time();
  document.addEventListener('visibilitychange', visible);
  track(); state(); modes(); time();
  closed.then(() => {
    off.forEach((f) => f());
    document.removeEventListener('visibilitychange', visible);
    list.destroy();
    open = null;
  });
}

export function watchNotices() { player.on('notice', (n) => toast(n.text, { error: n.error })); }
