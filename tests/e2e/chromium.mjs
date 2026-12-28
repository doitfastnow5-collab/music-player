import { createRequire } from 'node:module';
import { cpSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { serve } from './server.mjs';
import { mockMusic } from './mock.mjs';
const { chromium, devices } = createRequire('/opt/npm-tools/node_modules/')('playwright');
const FX = '/tmp/fx/'; const URL_ = 'http://localhost:8123/player/';
const root = new URL('../../docs/', import.meta.url).pathname;
let srv = await serve(8123, root);
const profile = mkdtempSync('/tmp/prof-');
const iphone = devices['iPhone 15'];
const opts = { ...iphone, defaultBrowserType: undefined, headless: true, colorScheme: 'light', acceptDownloads: true, args: ['--autoplay-policy=user-gesture-required'] };
let ctx; let page; const problems = []; const external = [];
async function launch() {
  ctx = await chromium.launchPersistentContext(profile, opts);
  page = ctx.pages()[0] ?? await ctx.newPage();
  page.on('pageerror', (e) => problems.push(`pageerror ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') problems.push(`console ${m.text()}`); });
  await mockMusic(ctx);
  ctx.on('request', (r) => { if (!/^(http:\/\/localhost:8123\/player\/|blob:|data:|https:\/\/(api\.audius\.co|archive\.org)\/)/.test(r.url())) external.push(r.url()); });
  await page.goto(URL_); await page.waitForSelector('.page');
}
const st = () => page.evaluate(async () => { const { player: p, library: l, engine: e } = await import('./js/app.js'); const a = document.querySelector('audio');
  return { title: p.track?.title, playing: p.playing, pos: p.position, dur: p.duration, idx: p.queue.index, len: p.queue.length, repeat: p.queue.repeat, shuffle: p.queue.shuffle, size: l.size, paused: a.paused, t: a.currentTime, loop: a.loop, ms: navigator.mediaSession.metadata?.title, mstate: navigator.mediaSession.playbackState, art: navigator.mediaSession.metadata?.artwork?.[0]?.src.slice(0, 15) }; });
const until = async (fn, what, ms = 8000) => { const t0 = Date.now(); let s; while (Date.now() - t0 < ms) { s = await st(); if (fn(s)) return s; await page.waitForTimeout(60); } throw new Error(`timeout: ${what} ${JSON.stringify(s)}`); };
const btn = (name, scope = page) => scope.getByRole('button', { name, exact: true });
const np = () => page.locator('dialog.full');
const tab = async (n) => { await page.locator('#tabs a', { hasText: n }).click(); };
const row = (title) => page.locator('#view .track', { has: page.locator('.title', { hasText: new RegExp(`^${title}$`) }) });
async function pick(files, opener) { const [fc] = await Promise.all([page.waitForEvent('filechooser'), opener()]); await fc.setFiles(files.map((f) => FX + f)); }
let pass = 0; const failed = [];
async function test(name, fn) {
  try { await fn(); pass++; console.log('ok  ', name); } catch (e) { failed.push(name); console.log('FAIL', name, '\n    ', e.message.split('\n').slice(0, 6).join('\n     '));
    await page.screenshot({ path: `/tmp/fail-${failed.length}.png` }).catch(() => {});
    await page.evaluate(() => document.querySelectorAll('dialog').forEach((d) => d.close())).catch(() => {}); }
}
await launch();

await test('starts empty, with working empty states and no songs in the code', async () => {
  for (const [h, t] of [['library/songs', 'No music yet'], ['library/albums', 'No music yet'], ['library/artists', 'No music yet'], ['favorites', 'No favorites yet'], ['recent', 'Nothing played yet'], ['playlists', 'You have no playlists yet.']]) {
    await page.evaluate((x) => { location.hash = `#/${x}`; }, h); await page.locator('.empty', { hasText: t }).waitFor({ timeout: 2000 }); }
  assert.equal((await st()).size, 0); assert.ok(await page.locator('#mini').isHidden());
  assert.equal(await page.locator('.row-buttons:visible').count(), 0);
});
await test('settings show offline readiness on the very first visit', async () => {
  const c2 = await (await chromium.launch()).newContext({ ...iphone }); const p2 = await c2.newPage(); await p2.goto(`${URL_}#/settings`);
  await p2.locator('.info-row', { hasText: 'Works without internet' }).getByText('Yes').waitFor({ timeout: 8000 }); await c2.browser().close();
});
await test('import: songs, tags, artwork, bad files reported', async () => {
  await tab('Library');
  await pick(['Alpha.mp3', 'Bravo.mp3', 'fake.mp3', 'Charlie.mp3', 'empty.mp3', 'noise.m4a', 'Delta.mp3', 'long.flac', 'Some Artist - Untagged.wav', 'o.opus'], () => btn('Import music').last().click());
  await page.getByText('Import finished with problems').waitFor({ timeout: 30000 });
  await page.getByText('7 songs added.').waitFor({ timeout: 500 }); assert.equal(await page.locator('.failures li').count(), 3);
  await page.screenshot({ path: '/tmp/s-import.png' });
  await btn('Done').click();
  const t = await page.evaluate(async () => { const { library } = await import('./js/app.js'); return library.sorted().map((x) => [x.title, x.artist, x.album, Math.round(x.duration), !!x.artId]); });
  assert.deepEqual(t.find((x) => x[0] === 'Alpha'), ['Alpha', 'Tone Band', 'Tones', 4, true]);
  assert.deepEqual(t.find((x) => x[0] === 'Untagged'), ['Untagged', 'Some Artist', '', 30, false]);
  assert.deepEqual(t.find((x) => x[0] === 'שיר ארוך').slice(1, 4), ['זמר', 'אלבום', 40]);
  const arts = await page.evaluate(async () => (await (await import('./js/app.js')).db.getAll('art')).length); assert.equal(arts, 1);
  await page.locator('.track img').first().waitFor();
  await page.screenshot({ path: '/tmp/s-library.png' });
});
await test('online search: play, like, playlist, save a song, free albums', async () => {
  const b2 = await chromium.launch({ args: ['--autoplay-policy=user-gesture-required'] }); const c2 = await b2.newContext({ ...iphone, serviceWorkers: 'block' }); await mockMusic(c2); const p2 = await c2.newPage(); const errs = []; p2.on('pageerror', (e) => errs.push(e.message)); p2.on('console', (m2) => { if (/Content Security/.test(m2.text())) errs.push(m2.text()); });
  const B = (n) => p2.getByRole('button', { name: n, exact: true }); const lib = (f) => p2.evaluate(`import('./js/app.js').then(${f})`);
  const T = (x) => p2.locator('#view .track', { has: p2.locator('.title', { hasText: new RegExp(`^${x}$`) }) }).first(); const kept = (n) => p2.waitForFunction(async (k) => (await import('./js/app.js')).library.all().filter((t) => t.size > 0).length === k, n, { timeout: 8000 });
  await p2.goto(`${URL_}#/search`); await T('Hit Song').waitFor({ timeout: 5000 }); await T('Opening').waitFor(); assert.equal(await T('Tuning').count(), 0); assert.equal(await p2.locator('#view .vlist a').count(), 0); await p2.screenshot({ path: '/tmp/s-free.png' });
  const field = p2.getByRole('searchbox'); await field.fill('sun'); await T('Sun Song 1').waitFor({ timeout: 5000 }); await T('Closing').waitFor(); assert.equal(await T('Hit Song').count(), 0); assert.equal(await T('Sun Song 4').count(), 0); await p2.screenshot({ path: '/tmp/s-online.png' });
  await T('Sun Song 1').locator('.track-main').click(); await p2.waitForFunction(() => { const a = document.querySelector('audio'); return !a.paused && a.currentTime > 0.3; }, null, { timeout: 8000 }); assert.equal(new URL(p2.url()).hash, '#/search');
  assert.equal(await lib(({ library }) => library.size), 0); await T('Sun Song 1').getByRole('button', { name: 'Add to favorites' }).click(); await p2.getByText('Your library').waitFor();
  await T('Closing').getByRole('button', { name: /More options/ }).click(); await B('Add to playlist').click(); await B('New playlist').click(); await p2.getByRole('textbox', { name: 'Playlist name' }).fill('Mix'); await B('Create').click(); await kept(1);
  assert.deepEqual(await lib(({ library, player }) => [library.size, library.favorites().length, library.playlists()[0].trackIds.length, player.track.title, player.playing]), [2, 1, 1, 'Sun Song 1', true]);
  await p2.reload(); await p2.waitForSelector('.page'); assert.deepEqual(await lib(({ library, player }) => [library.size, library.favorites().length, player.track?.title]), [2, 1, 'Sun Song 1']);
  await p2.goto(`${URL_}#/search`); await field.fill('zzzz'); await p2.getByText('No free song was found').waitFor({ timeout: 5000 });
  await p2.goto(`${URL_}#/free`); await p2.locator('.track', { hasText: 'הדג נחש' }).locator('button').click(); await p2.locator('iframe.embed').waitFor();
  assert.deepEqual(errs, []); await b2.close();
});
await test('a song from the search: starts at once, next is similar, previous goes back, add to playlist', async () => {
  const b2 = await chromium.launch({ args: ['--autoplay-policy=user-gesture-required'] }); const c2 = await b2.newContext({ ...iphone, serviceWorkers: 'block' }); await mockMusic(c2); const p2 = await c2.newPage(); const errs = []; p2.on('pageerror', (e) => errs.push(e.message));
  const now = () => p2.evaluate(async () => { const { player: p } = await import('./js/app.js'); const a = document.querySelector('audio'); return { title: p.track?.title, i: p.queue.index, n: p.queue.length, up: p.queue.upcoming, playing: !a.paused && a.currentTime > 0.2, src: a.src.slice(0, 5) }; });
  const wait = async (f, what) => { let s; for (let k = 0; k < 150; k++) { s = await now(); if (f(s)) return s; await p2.waitForTimeout(60); } throw new Error(`${what} ${JSON.stringify(s)}`); };
  const T = (x) => p2.locator('#view .track', { has: p2.locator('.title', { hasText: new RegExp(`^${x}$`) }) }).first(); const M = (n) => p2.locator('#mini').getByRole('button', { name: n, exact: true });
  await p2.goto(`${URL_}#/search`); await p2.getByRole('searchbox').fill('sun'); await T('Sun Song 1').waitFor(); await T('Sun Song 1').locator('.track-main').click();
  let s = await wait((x) => x.playing, 'plays'); assert.equal(s.src, 'https'); s = await wait((x) => x.up > 0, 'similar songs'); 
  await M('Next song').click(); const second = await wait((x) => x.playing && x.i === 1, 'next'); assert.notEqual(second.title, 'Sun Song 1');
  await M('Previous song').click(); await wait((x) => x.playing && x.title === 'Sun Song 1', 'previous');
  await T('Closing').locator('.track-main').click(); s = await wait((x) => x.playing && x.title === 'Closing', 'second tap'); assert.equal(s.i, 1);
  await M('Previous song').click(); await wait((x) => x.playing && x.title === 'Sun Song 1', 'the song heard before');
  await M('Next song').click(); await wait((x) => x.playing && x.i === 1, 'forward'); await wait((x) => x.up > 0, 'more');
  await p2.evaluate(async () => { const { player: p } = await import('./js/app.js'); p.seek(p.duration - 1); }); await wait((x) => x.playing && x.i === 2, 'moves on by itself');
  await p2.locator('.mini-main').click(); await p2.waitForTimeout(400); await p2.screenshot({ path: '/tmp/s-np-new.png' });
  await p2.getByRole('button', { name: 'Add to playlist', exact: true }).click(); await p2.getByRole('button', { name: 'New playlist', exact: true }).click(); await p2.getByRole('textbox', { name: 'Playlist name' }).fill('Mix'); await p2.getByRole('button', { name: 'Create', exact: true }).click();
  await p2.waitForFunction(async () => (await import('./js/app.js')).library.playlists()[0]?.trackIds.length === 1); await p2.evaluate(async () => { const { player: p, library: l } = await import('./js/app.js'); p.playTracks(l.playlists()[0].trackIds); });
  assert.deepEqual(errs, []); await b2.close();
});
await test('import: a ZIP album goes in directly; a ZIP without songs and a cut-off ZIP are reported', async () => {
  const c2 = await (await chromium.launch()).newContext({ ...iphone }); const p2 = await c2.newPage(); const errs = []; p2.on('pageerror', (e) => errs.push(e.message)); await p2.goto(URL_);
  const [fc] = await Promise.all([p2.waitForEvent('filechooser'), p2.getByRole('button', { name: 'Import music', exact: true }).last().click()]);
  await fc.setFiles(['photos.zip', 'album.zip', 'broken.zip'].map((f) => FX + f));
  await p2.getByText('3 songs added.').waitFor({ timeout: 20000 }); assert.equal(await p2.locator('.failures li').count(), 2);
  await p2.getByText('There are no songs in this ZIP file.').waitFor({ timeout: 500 }); await p2.getByText('The ZIP file is damaged').waitFor({ timeout: 500 });
  await p2.screenshot({ path: '/tmp/s-zip.png' }); await p2.getByRole('button', { name: 'Done', exact: true }).click();
  await p2.locator('#view .track', { hasText: 'Alpha' }).locator('.track-main').click();
  await p2.waitForFunction(() => { const a = document.querySelector('audio'); return !a.paused && a.currentTime > 0.3; }, null, { timeout: 8000 });
  assert.equal(await p2.locator('#view .track').count(), 3); assert.deepEqual(errs, []); await c2.browser().close();
});
await test('import: duplicates are recognised', async () => {
  await pick(['Alpha.mp3', 'Bravo.mp3'], () => btn('Import music').click());
  await page.getByText('2 songs already in your library.').waitFor(); await btn('Done').click(); assert.equal((await st()).size, 7);
});
await test('tap plays, media session is filled, pause and resume', async () => {
  await row('Alpha').locator('.track-main').click();
  let s = await until((x) => x.title === 'Alpha' && x.t > 0.3, 'plays'); assert.equal(s.mstate, 'playing'); assert.equal(s.ms, 'Alpha'); assert.equal(s.len, 7);
  s = await until((x) => x.art === 'data:image/jpeg', 'artwork on lock screen');
  await btn('Pause', page.locator('#mini')).click(); s = await st(); assert.ok(s.paused && !s.playing); const t = s.t;
  await page.waitForTimeout(400); assert.ok(Math.abs((await st()).t - t) < 0.05);
  await btn('Play', page.locator('#mini')).click(); await until((x) => x.t > t + 0.2, 'resumes');
});
await test('song end moves on by itself, without the ended event', async () => {
  await page.evaluate(() => { window.__ended = 0; document.querySelector('audio').addEventListener('ended', () => window.__ended++); });
  const a = await until((x) => x.title === 'Bravo' && x.t > 0.3, 'advance', 9000); assert.ok(a.loop);
  await until((x) => x.title === 'Charlie' && x.t > 0.2, 'advance again', 9000);
  assert.equal(await page.evaluate(() => window.__ended), 0);
});
await test('next and previous never run out', async () => {
  await btn('Pause', page.locator('#mini')).click(); await page.locator('.mini-main').click();
  const start = (await st()).idx; for (let i = 0; i < 16; i++) await btn('Next song', np()).click();
  let s = await st(); assert.equal(s.idx, (start + 16) % 7); assert.ok(!s.playing);
  for (let i = 0; i < 20; i++) await btn('Previous song', np()).click();
  s = await st(); assert.equal(s.idx, (((start - 4) % 7) + 7) % 7);
  await btn('Play', np()).click(); await until((x) => x.playing && x.t > 0.1 && x.ms === x.title, 'plays after many skips');
});
await test('rapid skipping while playing ends on the right song', async () => {
  const start = (await st()).idx; await page.evaluate(async () => { const { player } = await import('./js/app.js'); for (let i = 0; i < 9; i++) player.next(); });
  const s = await until((x) => x.playing && x.t > 0.3, 'plays'); assert.equal(s.idx, (start + 9) % 7);
  const real = await page.evaluate(async () => { const { player } = await import('./js/app.js'); return [document.querySelector('audio').duration, player.track.duration]; });
  assert.ok(Math.abs(real[0] - real[1]) < 0.2, String(real));
});
await test('seeking: tap, drag, 10 second buttons, previous goes back', async () => {
  await page.evaluate(async () => { const { player, library } = await import('./js/app.js'); const l = library.sorted(); player.playTracks(l.map((x) => x.id), l.findIndex((x) => x.duration > 35)); });
  await until((x) => x.t > 0.2 && x.dur > 39, 'long song');
  const b = await np().locator('.bar').boundingBox(); await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  let s = await until((x) => x.t > 19 && x.t < 23, 'tap seek');
  await btn('Forward 10 seconds', np()).click(); s = await until((x) => x.t > 29 && x.t < 34, '+10');
  await btn('Back 10 seconds', np()).click(); await until((x) => x.t > 19 && x.t < 25, '-10');
  await page.mouse.move(b.x + b.width / 2, b.y + 20); await page.mouse.down(); await page.mouse.move(b.x + b.width * 0.25, b.y + 20, { steps: 5 });
  assert.match(await np().locator('.np-times span').first().textContent(), /0:(09|10)/); assert.ok((await st()).t > 19);
  await page.mouse.up(); await until((x) => x.t > 9 && x.t < 13, 'drag seek');
  const { idx, len } = await st(); await btn('Previous song', np()).click(); s = await until((x) => x.idx !== idx && x.t < 2, 'back'); assert.equal(s.idx, (idx - 1 + len) % len);
});
await test('rapid seeks do not count as the end of the song', async () => {
  const title = (await st()).title;
  await page.evaluate(async () => { const { player } = await import('./js/app.js'); for (const t of [30, 5, 25, 1, 20, 0.2, 15]) { player.seek(t); await new Promise((r) => setTimeout(r, 40)); } });
  const s = await until((x) => x.t > 15.2, 'settles'); assert.equal(s.title, title);
});
await test('repeat one, repeat all, and stopping at the end', async () => {
  const setup = (rep) => page.evaluate(async (r) => { const { player, library } = await import('./js/app.js'); player.queue.repeat = r; const l = library.albums().find((a) => a.name === 'Tones').tracks; player.playTracks([l[0].id, l[1].id], 1); }, rep);
  await page.evaluate(async () => (await import('./js/app.js')).player.pause()); await setup('one'); await until((x) => x.title === 'Bravo' && x.t > 0 && x.t < 1, 'p'); await page.waitForTimeout(700); await page.waitForTimeout(3600); let s = await st(); assert.equal(s.title, 'Bravo'); assert.ok(s.playing && s.t < 2, JSON.stringify(s));
  await setup('all'); await until((x) => x.title === 'Alpha' && x.t > 0.2, 'wraps to first', 7000);
  await setup('off'); await until((x) => x.title === 'Bravo' && x.t > 0.1, 'p'); s = await until((x) => !x.playing, 'stops', 6000); assert.equal(s.title, 'Bravo'); assert.ok(s.pos < 0.2);
  await btn('Play', np()).click(); await until((x) => x.t > 0.2 && x.playing, 'plays again');
  const r = np().locator('.np-modes button').last(); for (const l of ['Repeating all songs', 'Repeating this song', 'Repeat is off']) { await r.click(); assert.equal(await r.getAttribute('aria-label'), l); }
});
await test('shuffle on and off keeps the song playing', async () => {
  await page.evaluate(async () => { const { player, library } = await import('./js/app.js'); const l = library.sorted(); player.playTracks(l.map((x) => x.id), l.findIndex((x) => x.duration > 35)); });
  await until((x) => x.t > 0.3, 'p'); const before = await st(); const sh = np().locator('.np-modes button').first();
  await sh.click(); let s = await st(); assert.ok(s.shuffle && s.idx === 0 && s.title === before.title && s.t >= before.t); await sh.click(); s = await st(); assert.equal(s.idx, before.idx); assert.ok(s.playing);
});
await test('queue: view, jump, drag to reorder, remove, clear', async () => {
  await btn('Show queue', np()).click(); const q = np().locator('.np-queue'); assert.equal(await q.locator('.vrow').count(), 7); await page.screenshot({ path: '/tmp/s-queue.png' });
  await page.evaluate(async () => { (await import('./js/app.js')).player.playAt(0); document.querySelector('.np-queue .vlist').scrollTop = 0; }); await page.waitForTimeout(200);
  const names = () => page.evaluate(async () => { const { player: p } = await import('./js/app.js'); return p.queue.items.map((e) => p.resolve(e.trackId).title); });
  const n0 = await names(); const g = await q.locator('.vrow', { hasText: n0[1] }).locator('.grip').boundingBox();
  await page.mouse.move(g.x + 20, g.y + 30); await page.mouse.down(); await page.mouse.move(g.x + 20, g.y + 30 + 128, { steps: 8 }); await page.mouse.up();
  const n1 = await names(); assert.deepEqual(n1, [n0[0], n0[2], n0[3], n0[1], ...n0.slice(4)]);
  await q.locator('.vrow', { hasText: n1[1] }).getByRole('button', { name: /More options/ }).click(); await btn('Remove from queue').click(); assert.equal((await st()).len, 6);
  await btn('Clear', q).click(); await btn('Clear', page.locator('dialog.sheet')).click(); await page.waitForTimeout(100); assert.equal((await st()).len, 1);
  await btn('Close player').click();
});
await test('menu: play next, add to queue, favorite', async () => {
  const menu = async (t, item) => { await row(t).getByRole('button', { name: /More options/ }).click(); await btn(item).click(); await page.waitForTimeout(80); };
  await menu('Bravo', 'Play next'); await menu('Charlie', 'Add to queue'); await menu('Delta', 'Play next');
  const n = await page.evaluate(async () => { const { player: p } = await import('./js/app.js'); return p.queue.items.map((e) => p.resolve(e.trackId).title); }); assert.deepEqual(n.slice(1), ['Delta', 'Bravo', 'Charlie']);
  await menu('Bravo', 'Add to favorites'); await page.goto(`${URL_}#/favorites`); await row('Bravo').waitFor(); assert.equal(await page.locator('#view .track').count(), 1);
});
await test('search in English and Hebrew, by artist and file name', async () => {
  await tab('Search'); const f = page.getByRole('searchbox');
  for (const [q, n] of [['brav', 1], ['tone band', 4], ['שיר', 1], ['זמר ארוך', 1], ['zzz', 0], ['OPUS', 1]]) { await f.fill(q); assert.equal(await page.locator('#view .track:has(.time)').count(), n, q); }
  await f.fill('delta'); await row('Delta').locator('.track-main').click(); await until((x) => x.title === 'Delta' && x.t > 0.1, 'plays from search'); await f.fill('');
});
await test('playlists: create, add, reorder, rename, remove, delete', async () => {
  await tab('Playlists'); await btn('New playlist').first().click(); await page.getByLabel('Playlist name').fill('הרשימה שלי <b>x</b>'); await btn('Create').click();
  await page.locator('h1', { hasText: '<b>x</b>' }).waitFor(); await btn('Add songs').click();
  const d = page.locator('dialog.picker'); for (const t of ['Alpha', 'Bravo', 'Charlie']) await d.getByRole('checkbox', { name: new RegExp(t) }).click(); await page.screenshot({ path: '/tmp/s-picker.png' }); await btn('Add 3 songs', d).click();
  await page.locator('#view .track').nth(2).waitFor(); const names = () => page.evaluate(async () => { const { library: l } = await import('./js/app.js'); return l.playlists()[0].trackIds.map((i) => l.get(i).title).join(); });
  assert.equal(await names(), 'Alpha,Bravo,Charlie'); const g = await row('Alpha').locator('.grip').boundingBox();
  await page.mouse.move(g.x + 20, g.y + 30); await page.mouse.down(); await page.mouse.move(g.x + 20, g.y + 160, { steps: 6 }); await page.mouse.up(); await page.waitForTimeout(150); assert.equal(await names(), 'Bravo,Charlie,Alpha');
  await btn('Playlist options').click(); await btn('Rename').click(); await page.getByLabel('Playlist name').fill('Mix'); await btn('Save').click(); await page.locator('h1', { hasText: /^Mix$/ }).waitFor();
  await row('Charlie').getByRole('button', { name: /More/ }).click(); await btn('Remove from this playlist').click(); await page.waitForTimeout(100); assert.equal(await names(), 'Bravo,Alpha');
  await btn('Play', page.locator('#view')).click(); await until((x) => x.title === 'Bravo' && x.len === 2 && x.t > 0.1, 'plays playlist'); await page.screenshot({ path: '/tmp/s-playlist.png' });
});
await test('albums and artists', async () => {
  await page.goto(`${URL_}#/library/albums`); await page.locator('#view a.track-main', { hasText: 'Tones' }).click(); await page.locator('#view .track').nth(3).waitFor();
  assert.deepEqual(await page.locator('#view .track .title').allTextContents(), ['Alpha', 'Bravo', 'Charlie', 'Delta']); await page.screenshot({ path: '/tmp/s-album.png' });
  await page.getByRole('link', { name: 'Back' }).click(); await page.getByRole('link', { name: 'Artists' }).click(); await page.locator('#view a', { hasText: 'זמר' }).click(); await row('שיר ארוך').waitFor();
});
await test('recently played', async () => {
  await tab('Playlists'); await page.locator('#view a', { hasText: 'Recently played' }).click(); const n = await page.locator('#view .track').count(); assert.ok(n >= 3, `count ${n}`);
  await btn('History options').click(); await btn('Clear history').click(); await btn('Clear').click(); await page.getByText('Nothing played yet').waitFor();
});
await test('edit details and artwork', async () => {
  await tab('Library'); await row('Untagged').getByRole('button', { name: /More/ }).click(); await btn('Edit details').click(); await page.getByLabel('Title', { exact: true }).fill('Renamed'); await page.getByLabel('Album', { exact: true }).fill('New');
  await page.locator('input[name=picture]').setInputFiles(`${FX}blue.png`); await btn('Save').click(); await row('Renamed').locator('img').waitFor();
});
await test('lock screen commands reach the player', async () => {
  // Chromium has no lock screen; this calls the same registered handlers the system would call.
  const s0 = await page.evaluate(() => new Promise((res) => { const set = MediaSession.prototype.setActionHandler; window.__h = {}; MediaSession.prototype.setActionHandler = function (a, f) { window.__h[a] = f; return set.call(this, a, f); }; res(1); })); assert.ok(s0);
  await page.evaluate(async () => { const { player, library } = await import('./js/app.js'); const l = library.sorted(); player.playTracks(l.map((x) => x.id), l.findIndex((x) => x.duration > 35)); }); await until((x) => x.t > 0.3 && x.t < 5, 'p'); await page.waitForFunction(() => 'seekforward' in window.__h);
  const call = (a, d) => page.evaluate(([x, y]) => window.__h[x]?.(y), [a, d]); assert.equal(await page.evaluate(() => window.__h.seekforward), null);
  await call('pause'); assert.ok(!(await st()).playing); await call('play'); await until((x) => x.playing && !x.paused, 'play'); await call('seekto', { seekTime: 20 }); await until((x) => x.t > 19.9, 'seekto');
  const i = (await st()).idx; await call('nexttrack'); await until((x) => x.idx === (i + 1) % 7 && x.t > 0.1, 'next'); await call('previoustrack'); await until((x) => x.idx === i, 'prev');
});
await test('an outside pause (call, headphones) shows as paused; outside resume shows as playing', async () => {
  await until((x) => x.t > 0.2 && x.playing, 'p'); await page.evaluate(() => document.querySelector('audio').pause()); await until((x) => !x.playing && x.mstate === 'paused', 'paused');
  await page.evaluate(() => document.querySelector('audio').play()); await until((x) => x.playing && x.mstate === 'playing', 'resumed');
});
await test('playback that stands still is recovered', async () => {
  // Freezes the element's clock like the iOS 26 reopening bug, until its source is set again.
  await page.evaluate(() => { const a = document.querySelector('audio'); const d = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime'); const at = a.currentTime; let frozen = true;
    Object.defineProperty(a, 'currentTime', { configurable: true, get() { return frozen ? at : d.get.call(this); }, set(v) { d.set.call(this, v); } }); new MutationObserver(() => { frozen = false; }).observe(a, { attributes: true, attributeFilter: ['src'] }); });
  const t0 = (await st()).t; await until((x) => x.t > t0 + 1, 'recovers', 12000); assert.ok((await st()).playing);
  assert.ok((await page.evaluate(() => localStorage.getItem('player.errors'))).includes('stood still'));
});
await test('missing audio: message, and the next song plays', async () => {
  await page.evaluate(async () => { const { player, library, db } = await import('./js/app.js'); const l = library.sorted(); const v = l.find((x) => x.title === 'Alpha'); player.playTracks([l.find((x) => x.title === 'Delta').id]); await new Promise((r) => setTimeout(r, 200)); window.__keep = await db.get('files', v.id); await db.delete('files', v.id); player.playTracks([v.id, l.find((x) => x.title === 'Delta').id], 0); });
  await page.locator('.toast.error', { hasText: 'could not be played' }).waitFor(); await until((x) => x.title === 'Delta' && x.t > 0.2, 'goes on');
  await page.evaluate(async () => { await (await import('./js/app.js')).db.put('files', window.__keep); });
});
await test('deleting the playing song moves on; deleted song leaves playlists', async () => {
  await tab('Library'); await page.evaluate(async () => { const { player, library } = await import('./js/app.js'); const l = library.sorted(); player.playTracks([l.find((x) => x.title === 'Bravo').id, l.find((x) => x.duration > 35).id], 0); }); await until((x) => x.t > 0.2, 'p');
  await row('Bravo').getByRole('button', { name: /More/ }).click(); await btn('Delete from library').click(); await btn('Delete').click();
  await until((x) => x.title === 'שיר ארוך' && x.playing && x.t > 0.1, 'moves on'); const r = await page.evaluate(async () => { const { library: l, db } = await import('./js/app.js'); return [l.size, l.playlists()[0].trackIds.length, (await db.getAll('files')).length]; }); assert.deepEqual(r, [6, 1, 6]);
});
await test('play after a failed song never plays another song under its name', async () => {
  await page.evaluate(async () => { const { player, library, db } = await import('./js/app.js'); const l = library.sorted(); const a = l.find((x) => x.duration > 35); const v = l.find((x) => x.title === 'Alpha'); player.queue.repeat = 'off'; player.playTracks([a.id]); await new Promise((r) => setTimeout(r, 300)); window.__keep = await db.get('files', v.id); await db.delete('files', v.id); player.addToQueue([v.id]); player.next(); });
  await until((x) => x.title === 'Alpha' && !x.playing, 'stops'); await page.evaluate(async () => (await import('./js/app.js')).player.play()); await page.waitForTimeout(500); let s = await st(); assert.ok(s.paused && !s.playing, JSON.stringify(s));
  await page.evaluate(async () => { const { player, db } = await import('./js/app.js'); await db.put('files', window.__keep); player.play(); }); s = await until((x) => x.playing && x.t > 0.2, 'plays once the file is back'); assert.ok(Math.abs(await page.evaluate(() => document.querySelector('audio').duration) - 4) < 0.2);
});
await test('changes made at the same moment are all kept; a deleted song stays deleted', async () => {
  const r = await page.evaluate(async () => { const { library: l, db, player } = await import('./js/app.js'); player.pause(); const t = l.all().find((x) => x.title === 'Delta'); const c = t.playCount; const f = !!t.favorite; await Promise.all([l.markPlayed(t.id), l.toggleFavorite(t.id), l.markPlayed(t.id)]); const d = (await db.getAll('tracks')).find((x) => x.id === t.id); const ok = d.playCount === c + 2 && !!d.favorite !== f;
    const o = l.all().find((x) => x.title === 'Opus Song'); const file = await l.file(o.id); await Promise.all([l.remove([o.id]), l.markPlayed(o.id)]); const gone = !l.has(o.id) && !(await db.getAll('tracks')).some((x) => x.id === o.id); await l.add(o, file); return [ok, gone]; }); assert.deepEqual(r, [true, true]);
});
await test('messages can be tapped while a dialog is open; report is copied', async () => {
  await page.locator('.mini-main').click(); await page.evaluate(async () => { (await import('./js/ui/overlay.js')).toast('Hello', { sticky: true, action: { label: 'Do it', run: () => { window.__did = 1; } } }); }); await btn('Do it').click({ timeout: 2000 }); assert.equal(await page.evaluate(() => window.__did), 1); await btn('Close player').click(); await page.locator('body > #toasts').waitFor({ state: 'attached', timeout: 2000 });
  await tab('Settings'); await ctx.grantPermissions(['clipboard-read', 'clipboard-write']); await btn('Copy report').click(); await page.getByText('Copied').waitFor(); assert.match(await page.evaluate(() => navigator.clipboard.readText()), /App version/);
});
let backup;
await test('backup and restore', async () => {
  await tab('Settings'); await page.evaluate(() => { navigator.canShare = undefined; }); const [d] = await Promise.all([page.waitForEvent('download'), btn('Save backup').click()]); backup = `${FX}backup.json`; await d.saveAs(backup);
  const j = JSON.parse(readFileSync(backup)); assert.equal(j.tracks.length, 6); await page.evaluate(async () => { const { library: l } = await import('./js/app.js'); await l.deletePlaylist(l.playlists()[0].id); });
  await pick(['backup.json'], () => btn('Restore backup').click()); await page.getByText('6 songs and 1 playlist restored.').waitFor(); await pick(['red.jpg'], () => btn('Restore backup').click()); await page.getByText(/not a player backup/).waitFor();
  await page.screenshot({ path: '/tmp/s-settings.png' });
});
await test('device check: plays its tones, saves nothing, brings the queue back', async () => {
  const before = await st(); await btn('Check this device').click(); await page.locator('.checks li').nth(5).waitFor({ timeout: 8000 }); const lines = await page.locator('.checks li').evaluateAll((l) => l.map((x) => `${x.className} ${x.textContent}`)); console.log('      ', lines.join(' | '));
  await btn('Start sound test').click(); await until((x) => /Test tone 1/.test(x.title) && x.t > 0.3 && x.len === 3, 'tone'); await page.evaluate(async () => (await import('./js/app.js')).player.seek(19.3)); await until((x) => /Test tone 2/.test(x.title) && x.t > 0.2, 'tone 2'); await page.screenshot({ path: '/tmp/s-check.png' });
  await btn('Close').click(); const s = await until((x) => x.title === before.title, 'queue back'); assert.equal(s.len, before.len); assert.equal(s.size, 6); assert.ok(!s.playing);
});
await test('restart: library, queue, position and settings are kept', async () => {
  await page.evaluate(async () => { const { player, library } = await import('./js/app.js'); const l = library.sorted(); player.playTracks(l.map((x) => x.id), l.findIndex((x) => x.duration > 35)); player.cycleRepeat(); }); await until((x) => x.t > 0.2, 'p'); await page.evaluate(async () => (await import('./js/app.js')).player.seek(17)); await until((x) => x.t > 17.2, 's'); const a = await st(); await page.waitForTimeout(500);
  await ctx.close(); await launch(); const b = await until((x) => x.title === a.title && x.pos > 16, 'restored'); assert.ok(!b.playing); assert.equal(b.len, a.len); assert.equal(b.repeat, a.repeat); assert.ok(Math.abs(b.pos - a.pos) < 2, `${a.pos} ${b.pos}`);
  await btn('Play', page.locator('#mini')).click(); await until((x) => x.t > b.pos + 0.3 && x.t < b.pos + 5, 'continues at the same place');
});
await test('offline: server switched off, app restarts and plays', async () => {
  await page.waitForFunction(async () => (await (await import('./js/core/offline.js')).offlineState()).ready, null, { timeout: 8000 }); await ctx.close(); await srv.close(); await launch();
  assert.equal((await st()).size, 6); await row('Delta').locator('.track-main').click(); await until((x) => x.title === 'Delta' && x.t > 0.3, 'plays offline'); await tab('Settings'); await page.getByText('Works without internet').waitFor();
  await page.goto(`${URL_}?x=1#/playlists`); await page.locator('h1', { hasText: 'Playlists' }).waitFor(); problems.splice(0, problems.length, ...problems.filter((p) => !/ERR_CONNECTION_REFUSED|sw\.js/.test(p)));
});
await test('import works offline too', async () => { await tab('Library'); await pick(['Bravo.mp3'], () => btn('Import music').click()); await page.getByText('1 song added.').waitFor(); await btn('Done').click(); });
await test('app update: offered, applied, music kept; broken update is refused', async () => {
  const next = mkdtempSync('/tmp/next-'); cpSync(new URL('../../', import.meta.url).pathname, next, { recursive: true, filter: (p) => !/\.git\/|\.git$/.test(p) }); const css = `${next}/docs/css/app.css`; writeFileSync(css, `${readFileSync(css)}\n#tabs{letter-spacing:1px}`); execFileSync('node', [`${next}/tools/build.mjs`]);
  const good = readFileSync(css); writeFileSync(css, 'broken'); srv = await serve(8123, `${next}/docs/`); await ctx.close(); await launch(); await page.waitForTimeout(1500); assert.equal(await btn('Update').count(), 0); assert.equal((await st()).size, 7);
  writeFileSync(css, good); await ctx.close(); await launch(); await btn('Update').click({ timeout: 8000 }); await page.waitForFunction(() => getComputedStyle(document.querySelector('#tabs')).letterSpacing === '1px', null, { timeout: 8000 }); await until((x) => x.size === 7, 'library after update');
  problems.splice(0, problems.length, ...problems.filter((p) => !/ServiceWorker|sw\.js|not the expected/.test(p))); rmSync(next, { recursive: true });
});
await test('delete everything', async () => { await tab('Settings'); await btn('Delete all music and data').click(); await btn('Delete all').click(); await until((x) => x.size === 0 && x.len === 0, 'empty'); const n = await page.evaluate(async () => { const { db } = await import('./js/app.js'); return (await Promise.all(['tracks', 'files', 'art', 'playlists'].map((s) => db.getAll(s)))).map((x) => x.length); }); assert.deepEqual(n, [0, 0, 0, 0]); });
await test('no request ever left the app, no script errors', async () => { assert.deepEqual(external, []); assert.deepEqual(problems, []); });
await ctx.close(); await srv.close(); rmSync(profile, { recursive: true });
console.log(`\n${pass} passed, ${failed.length} failed`); process.exit(failed.length ? 1 : 0);
