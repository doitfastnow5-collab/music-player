import { reportError } from './core/events.js';
import { isIOS, isStandalone } from './core/util.js';
import { applyUpdate, startOffline, updates } from './core/offline.js';
import { h } from './ui/dom.js';
import { toast } from './ui/overlay.js';
import { startRouter } from './ui/router.js';
import { mountMini, watchNotices } from './ui/nowplaying.js';
import { library, player } from './app.js';

addEventListener('error', (e) => reportError(e.error ?? e.message, 'window'));
addEventListener('unhandledrejection', (e) => reportError(e.reason, 'promise'));

const view = document.getElementById('view');

function installHint() {
  if (!isIOS() || isStandalone()) return;
  document.getElementById('app').prepend(h('aside', { class: 'install' }, h('strong', {}, 'Add this app to your Home Screen first. '),
    'Tap Share, then “Add to Home Screen”, and open it from there. Music imported here in Safari will not appear in the Home Screen app.'));
}

async function start() {
  installHint();
  await library.load();
  watchNotices();
  // Before the screens appear, so a quick first tap cannot be overwritten by the saved queue.
  await player.restore().catch((err) => reportError(err, 'restore'));
  mountMini(document.getElementById('mini'));
  startRouter(view, document.getElementById('tabs'));
}

updates.on('ready', () => toast('A new version is ready.', { sticky: true, action: { label: 'Update', run: applyUpdate } }));

start().catch((err) => {
  reportError(err, 'start');
  view.replaceChildren(h('div', { class: 'empty' }, h('h2', {}, 'The app could not open its storage'),
    h('p', {}, 'Close the app completely and open it again. In Safari, private browsing must be off.'), h('p', { class: 'sub' }, String(err?.message ?? err)),
    h('button', { type: 'button', class: 'btn primary', onclick: () => location.reload() }, 'Try again')));
});
startOffline();
