import { h, icon } from './dom.js';
import { openDialog } from './overlay.js';
import { runChecks } from '../core/device.js';
import { player } from '../app.js';
import { makeWav } from '../player/engine.js';

const TONES = [['Test tone 1 (low)', 262], ['Test tone 2 (middle)', 330], ['Test tone 3 (high)', 392]];
const SECONDS = 20;

/** Three generated tones that go through the real player. They are never saved. */
const tones = () => TONES.map(([title, hz], i) => ({
  track: { id: `check-${i}`, title, artist: 'Device check', album: '', duration: SECONDS, artId: null, favorite: 0 },
  blob: makeWav(SECONDS, (t, len) => {
    const beat = t % 1;
    return 0.16 * Math.sin(2 * Math.PI * hz * t) * Math.min(1, beat * 30) * Math.exp(-beat * 2.5) * Math.min(1, (len - t) * 20);
  }),
}));

export function openCheck() {
  const list = h('ul', { class: 'checks' }, h('li', {}, 'Checking…'));
  const stage = h('p', { class: 'sub' }, '');
  const start = h('button', { type: 'button', class: 'btn primary', onclick: () => {
    if (player.checking) player.endCheck(); else player.startCheck(tones());
    sync();
  } });
  const sync = () => {
    start.textContent = player.checking ? 'Stop sound test' : 'Start sound test';
    stage.textContent = player.checking ? `${player.playing ? 'Playing' : 'Paused'}: ${player.track?.title ?? ''}` : '';
  };
  const { closed } = openDialog((close) => h('div', { class: 'check-body' },
    h('h2', {}, 'Check this device'), list,
    h('button', { type: 'button', class: 'btn', onclick: run }, 'Check again'),
    h('h2', {}, 'Sound and lock screen'),
    h('p', {}, 'Plays three short tones made by the app. They are not music and are not saved.'),
    h('ol', {},
      h('li', {}, 'Start the test and lock the iPhone.'),
      h('li', {}, 'Wait 20 seconds. The next, higher tone should start by itself.'),
      h('li', {}, 'On the lock screen, try pause, play, next, previous and the progress bar.'),
      h('li', {}, 'With AirPods or Bluetooth, try their play and skip controls.')),
    stage,
    h('div', { class: 'row-buttons' }, h('button', { type: 'button', class: 'btn', onclick: () => close() }, 'Close'), start)),
  { className: 'sheet form', label: 'Check this device', dismissable: false });

  async function run() {
    const results = await runChecks();
    list.replaceChildren(...results.map((r) => h('li', { class: r.ok ? 'ok' : 'bad' }, icon(r.ok ? 'check' : 'close'),
      h('span', {}, r.name, r.detail ? h('span', { class: 'sub' }, r.detail) : null))));
  }
  const off = [player.on('state', sync), player.on('track', sync)];
  sync();
  run();
  return closed.then(() => { off.forEach((f) => f()); player.endCheck(); });
}
