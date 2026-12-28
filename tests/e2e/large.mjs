// Speed with a very large library. Details are generated in the test browser only.
import { createRequire } from 'node:module';
import { serve } from './server.mjs';
const { chromium, devices } = createRequire('/opt/npm-tools/node_modules/')('playwright');
const N = Number(process.argv[2] ?? 10000);
const srv = await serve(8126, new URL('../../docs/', import.meta.url).pathname);
const b = await chromium.launch(); const c = await b.newContext({ ...devices['iPhone 15'] }); const page = await c.newPage();
page.on('pageerror', (e) => console.log('ERROR', e.message));
await page.goto('http://localhost:8126/player/'); await page.waitForSelector('.page');
await page.evaluate(async (n) => { const { db } = await import('./js/app.js'); const { makeWav } = await import('./js/player/engine.js'); const blob = makeWav(30, (t) => Math.sin(t * 2000) * 0.1);
  await db.tx(['tracks', 'files'], 'readwrite', (s) => { for (let i = 0; i < n; i++) { s.tracks.put({ id: `t${i}`, fp: `f${i}`, title: `Song ${(i * 7919) % n}`, artist: `Artist ${i % 700}`, album: `Album ${i % 1500}`, albumArtist: '', trackNo: i % 12, discNo: 0, year: '', genre: '', duration: 30, size: 1, mime: 'audio/wav', fileName: `${i}.wav`, addedAt: i, favorite: 0, lastPlayedAt: 0, playCount: 0, artId: null }); if (i % 100 === 0) s.files.put({ id: `t${i}`, blob, type: 'audio/wav' }); } }); }, N);
await c.newCDPSession(page).then((s) => s.send('Emulation.setCPUThrottlingRate', { rate: 4 }));
const t0 = Date.now(); await page.reload(); await page.waitForSelector('.vrow'); console.log(`${N} songs, processor slowed 4x`); console.log('start', Date.now() - t0, 'ms');
console.log(await page.evaluate(async () => { const { library: l, player: p } = await import('./js/app.js'); const out = {}; const time = async (k, f) => { const t = performance.now(); await f(); out[k] = Math.round(performance.now() - t); };
  const frame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r))); const go = (x) => async () => { location.hash = x; await frame(); await frame(); };
  await time('search', () => l.search('song 77')); await time('albums', go('#/library/albums')); await time('artists', go('#/library/artists')); await time('songs', go('#/library/songs'));
  const ids = l.sorted().map((t) => t.id); const s = ids.findIndex((x) => /00$/.test(x)); await time('playAll', () => p.playTracks(ids, s, { shuffle: false })); await time('shuffle', () => p.setShuffle(true)); await time('next', () => p.next()); await time('favorite', () => l.toggleFavorite('t0')); await time('markPlayed', () => l.markPlayed('t0'));
  const v = document.querySelector('#view .vlist'); let worst = 0; for (let i = 0; i < 40; i++) { v.scrollTop += 5000; const t = performance.now(); await frame(); worst = Math.max(worst, performance.now() - t); } out.worstScrollFrame = Math.round(worst); out.rowsInPage = document.querySelectorAll('.vrow').length; return out; }));
await b.close(); await srv.close();
