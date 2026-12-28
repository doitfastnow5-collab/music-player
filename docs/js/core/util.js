export const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

export function uid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function formatTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '--:--';
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`;
}

export function formatBytes(n) {
  if (!Number.isFinite(n)) return 'unknown';
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let i = -1;
  do { n /= 1024; i++; } while (n >= 1024 && i < units.length - 1);
  return `${n < 10 ? n.toFixed(1) : Math.round(n)} ${units[i]}`;
}

export function shuffled(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function debounce(fn, ms) {
  let t = 0;
  const run = () => { clearTimeout(t); t = 0; fn(); };
  const d = () => { clearTimeout(t); t = setTimeout(run, ms); };
  d.flush = () => { if (t) run(); };
  return d;
}

/** Lower-case, accent- and niqqud-insensitive form used for search and grouping. */
export function normalize(text) {
  return String(text ?? '').normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase()
    .replace(/["'׳״’`]/g, '').replace(/\s+/g, ' ').trim();
}

export const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

export const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent)
  || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

export const isStandalone = () => navigator.standalone === true
  || matchMedia('(display-mode: standalone)').matches;
