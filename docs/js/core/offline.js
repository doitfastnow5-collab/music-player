import { Emitter, reportError } from './events.js';

/** Service worker registration and app updates. */
export const updates = new Emitter();
let registration = null;
let lastCheck = 0;

export async function startOffline() {
  if (!('serviceWorker' in navigator)) return;
  try {
    registration = await navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' });
    if (registration.waiting && navigator.serviceWorker.controller) updates.emit('ready');
    registration.addEventListener('updatefound', () => {
      const worker = registration.installing;
      worker?.addEventListener('statechange', () => {
        if (worker.state === 'installed' && navigator.serviceWorker.controller) updates.emit('ready');
      });
    });
    lastCheck = Date.now();
    document.addEventListener('visibilitychange', () => {
      if (document.hidden || !navigator.onLine || Date.now() - lastCheck < 3600e3) return;
      lastCheck = Date.now();
      registration.update().catch(() => {});
    });
  } catch (err) { reportError(err, 'serviceWorker'); }
}

/** Switches to the downloaded version. Music and playlists are not affected. */
export function applyUpdate() {
  const waiting = registration?.waiting;
  if (!waiting) { location.reload(); return; }
  navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true });
  waiting.postMessage('activate');
}

export async function checkForUpdate() {
  if (!registration) return 'Updates are not available in this browser.';
  if (!navigator.onLine) return 'You are offline.';
  await registration.update();
  if (registration.installing || registration.waiting) {
    if (registration.waiting) updates.emit('ready');
    return 'A new version is available.';
  }
  return 'You have the latest version.';
}

/** Asks the active worker which version it holds and whether every app file is saved. */
export async function offlineState() {
  const worker = navigator.serviceWorker?.controller ?? registration?.active;
  if (!worker) return { ready: false, version: null };
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    const timer = setTimeout(() => resolve({ ready: false, version: null }), 3000);
    port1.onmessage = (e) => { clearTimeout(timer); resolve(e.data); };
    worker.postMessage('state', [port2]);
  });
}
