// Runs the app in a real WebKit engine (WebKitGTK MiniBrowser through WebKitWebDriver).
//   sh tests/e2e/fixtures.sh /tmp/fx && node tests/e2e/webkit.mjs
// Uses ports 8140-8142 and a private copy of docs/. Needs Xvfb and pulseaudio.
// Playback tests need the GStreamer codec plugins (base, good, libav). Without them those tests are
// reported as SKIP, never as passed, and the library is filled without the importer's decode probe.
import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import assert from 'node:assert/strict';
import { serve } from './server.mjs';

const FX = '/tmp/fx/'; const OUT = process.env.SHOTS ?? '/tmp/wk-shots/'; mkdirSync(OUT, { recursive: true });
const BROWSER = '/usr/lib/x86_64-linux-gnu/webkit2gtk-4.1/MiniBrowser';
const tmp = mkdtempSync('/tmp/wk-'); const docs = `${tmp}/docs/`;
cpSync(new URL('../../docs/', import.meta.url).pathname, docs, { recursive: true });
for (const d of ['run', 'config', 'data', 'cache']) mkdirSync(`${tmp}/${d}`, { recursive: true, mode: 0o700 });
const env = { ...process.env, DISPLAY: ':97', HOME: tmp, XDG_RUNTIME_DIR: `${tmp}/run`, XDG_CONFIG_HOME: `${tmp}/config`, XDG_DATA_HOME: `${tmp}/data`, XDG_CACHE_HOME: `${tmp}/cache`,
  PULSE_SERVER: `unix:${tmp}/run/pulse.sock`, NO_PROXY: 'localhost,127.0.0.1', no_proxy: 'localhost,127.0.0.1', LIBGL_ALWAYS_SOFTWARE: '1' };
const kids = new Set();
const run = (cmd, args) => { const p = spawn(cmd, args, { env, stdio: 'ignore' }); kids.add(p); p.on('exit', () => kids.delete(p)); return p; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stop = (p) => new Promise((ok) => { if (p.exitCode !== null || p.signalCode) { ok(); return; } p.once('exit', ok); p.kill(); setTimeout(() => p.kill('SIGKILL'), 4000).unref(); });

run('Xvfb', [':97', '-screen', '0', '800x1000x24', '-nolisten', 'tcp']);
run('pulseaudio', ['-n', '--daemonize=no', '--exit-idle-time=-1', '--use-pid-file=no', '-L', 'module-null-sink', '-L', `module-native-protocol-unix auth-anonymous=1 socket=${tmp}/run/pulse.sock`]);
run('WebKitWebDriver', ['-p', '8141']);
let srv = await serve(8140, docs); await sleep(1500);

// MiniBrowser cannot get narrower than 447 px, so the app runs in a 393x760 frame of a page on the same origin.
let online = true; let job = null; let waiting = null; let agentUp = 0;
const AGENT = `const f=document.querySelector('iframe');const wait=(ms)=>new Promise((r)=>setTimeout(r,ms));
f.onload=async()=>{const d=f.contentDocument;const s=d.createElement('script');s.type='module';s.src='/agent/bridge.js';d.head.append(s);while(!f.contentWindow.__app)await wait(50);
for(;;){const j=await(await fetch('/agent/next')).json();if(!j)continue;let out;try{out={v:await(0,eval)('('+j.fn+')')(f.contentWindow.__app,f.contentWindow,...j.args)}}catch(e){out={e:String(e&&e.stack||e)}}await fetch('/agent/done',{method:'POST',body:JSON.stringify(out)})}}`;
const front = createServer(async (req, res) => {
  const path = new URL(req.url, 'http://x').pathname; const send = (type, body) => res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' }).end(body);
  if (path === '/agent') { agentUp++; send('text/html', '<!doctype html><style>body{margin:0}iframe{width:393px;height:760px;border:0}</style><iframe src="/player/"></iframe><script src="/agent/a.js"></script>'); return; }
  if (path === '/frame') { send('text/html', '<!doctype html><style>body{margin:0;background:#888}body{margin:0}iframe{width:393px;height:760px;border:0;display:block}</style><iframe src="/player/"></iframe>'); return; }
  if (path === '/agent/a.js') { send('text/javascript', AGENT); return; }
  if (path === '/agent/bridge.js') { send('text/javascript', "import * as app from '/player/js/app.js'; window.__app = app;"); return; }
  if (path.startsWith('/agent/fx/')) { send('application/octet-stream', readFileSync(FX + decodeURIComponent(path.slice(10)))); return; }
  if (path === '/agent/next') { waiting = res; feed(); return; }
  if (path === '/agent/done') { let b = ''; for await (const c of req) b += c; send('text/plain', ''); const j = job; job = null; const r = JSON.parse(b); if (r.e) j.no(new Error(r.e)); else j.ok(r.v); return; }
  if (!online) { req.socket.destroy(); return; }
  const r = await fetch(`http://127.0.0.1:8140${req.url}`); res.writeHead(r.status, { 'Content-Type': r.headers.get('content-type') ?? '' }).end(Buffer.from(await r.arrayBuffer()));
}); await new Promise((ok) => { front.listen(8142, '127.0.0.1', ok); });

/* ---- WebDriver ---- */
const APP = 'http://localhost:8142/player/'; let S = '';
async function wd(method, path, body) {
  const res = await fetch(`http://127.0.0.1:8141${path}`, { method, body: body ? JSON.stringify(body) : undefined });
  const { value } = await res.json(); if (value?.error) throw new Error(`${value.error}: ${value.message}`); return value;
}
const EL = 'element-6066-11e4-a52e-4f735466cecf';
/** Runs a function inside the page; it gets the app module and the arguments. */
async function page(fn, ...args) {
  const r = await wd('POST', `${S}/execute/async`, { args, script: `const a=[...arguments];const done=a.pop();import('./js/app.js').then((app)=>(${fn})(app,...a)).then((v)=>done({v}),(e)=>done({e:String(e?.stack??e)}))` });
  if (r.e) throw new Error(r.e); return r.v;
}
async function until(fn, what, ms = 8000, ...args) { const t0 = Date.now(); let v; while (Date.now() - t0 < ms) { v = await page(fn, ...args); if (v) return v; await sleep(80); } throw new Error(`timeout: ${what}; state ${JSON.stringify(await st())}; toasts ${JSON.stringify(await toasts())}`); }
const st = () => page(({ player: p, library: l }) => { const a = document.querySelector('audio'); return { title: p.track?.title, playing: p.playing, pos: p.position, dur: p.duration, idx: p.queue.index, len: p.queue.length, repeat: p.queue.repeat, size: l.size, t: a.currentTime, paused: a.paused, loop: a.loop, err: a.error?.code }; });
const toasts = () => page(() => [...document.querySelectorAll('.toast')].map((x) => x.textContent));
async function untilSt(fn, what, ms = 8000) { const t0 = Date.now(); let s; while (Date.now() - t0 < ms) { s = await st(); if (fn(s)) return s; await sleep(60); } throw new Error(`timeout: ${what} ${JSON.stringify(s)}`); }
/** Finds a visible button by its exact label or text, inside `scope` or the topmost dialog. */
const find = (name, scope) => page((_, n, sc) => {
  const root = sc ? document.querySelector(sc) : [...document.querySelectorAll('dialog[open]')].at(-1) ?? document;
  return [...root.querySelectorAll('button, #tabs a')].find((b) => b.getClientRects().length && (b.getAttribute('aria-label') ?? b.textContent).trim() === n) ?? null;
}, name, scope ?? null);
async function click(name, scope) { const el = await find(name, scope); assert.ok(el, `no button "${name}" ${scope ?? ''}`); await wd('POST', `${S}/element/${el[EL]}/click`, {}); }
async function clickSel(sel) { const el = await wd('POST', `${S}/element`, { using: 'css selector', value: sel }); await wd('POST', `${S}/element/${el[EL]}/click`, {}); }
const box = (sel) => page((_, s) => { const r = document.querySelector(s).getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; }, sel);
/** Real mouse input: press at the first point, move through the others, release. */
async function mouse(points) {
  const mv = ([x, y], duration = 0) => ({ type: 'pointerMove', duration, x: Math.round(x), y: Math.round(y) });
  await wd('POST', `${S}/actions`, { actions: [{ type: 'pointer', id: 'm', parameters: { pointerType: 'mouse' }, actions: [mv(points[0]), { type: 'pointerDown', button: 0 }, ...points.slice(1).map((p) => mv(p, 60)), { type: 'pointerUp', button: 0 }] }] });
}
const shot = async (name) => { await sleep(150); writeFileSync(`${OUT}${name}.png`, Buffer.from(await wd('GET', `${S}/screenshot`), 'base64')); };
async function open() {
  const v = await wd('POST', '/session', { capabilities: { alwaysMatch: { 'webkitgtk:browserOptions': { binary: BROWSER, args: ['--automation'] } } } });
  S = `/session/${v.sessionId}`; await wd('POST', `${S}/window/rect`, { width: 447, height: 798 }); await load(); return v.capabilities.browserVersion;
}
async function load() {
  await wd('POST', `${S}/url`, { url: 'http://localhost:8142/frame' }); await wd('POST', `${S}/frame`, { id: 0 });
  for (let i = 0; !(await wd('POST', `${S}/execute/sync`, { script: 'return !!document.querySelector(".page")', args: [] })); i++) { assert.ok(i < 60, 'app did not start'); await sleep(100); }
}
async function pickFiles(names, label = 'Import music') {
  // Without files chosen beforehand, WebKit's automation answers the picker with "cancel", and the app then removes its input.
  await page(() => { document.addEventListener('cancel', (e) => { if (e.target.matches?.('input[data-import]')) e.stopImmediatePropagation(); }, true); });
  await click(label); const el = await wd('POST', `${S}/element`, { using: 'css selector', value: 'input[data-import]' });
  await wd('POST', `${S}/element/${el[EL]}/value`, { text: names.map((n) => FX + n).join('\n') });
}

/* ---- results ---- */
let pass = 0; const failed = []; const skipped = []; let codecs = false;
async function test(name, fn, needs) {
  if (needs === 'codecs' && !codecs) { skipped.push(name); console.log('SKIP', name, '(no audio decoder in this WebKitGTK)'); return; }
  try { const note = await fn(); pass++; console.log('ok  ', name, note ?? ''); } catch (e) {
    failed.push(name); console.log('FAIL', name, '\n    ', e.message.split('\n').slice(0, 40).join('\n     ')); await shot(`fail-${failed.length}`).catch(() => {});
    await page(() => document.querySelectorAll('dialog').forEach((d) => d.close())).catch(() => {});
  }
}
console.log('WebKitGTK', await open());
codecs = await page(() => new Promise((ok) => { // decides by really decoding a WAV made in the page
  import('./js/player/engine.js').then(({ makeWav }) => { const a = new Audio(); a.onloadedmetadata = () => ok(a.duration > 0.5); a.onerror = () => ok(false); setTimeout(() => ok(false), 4000); a.src = URL.createObjectURL(makeWav(1, () => 0)); }); }));
console.log('viewport', JSON.stringify(await page(() => [innerWidth, innerHeight])), 'can decode audio:', codecs);

await test('starts with an empty library and no script errors', async () => {
  assert.equal((await st()).size, 0);
  for (const [h, t] of [['library/songs', 'No music yet'], ['library/albums', 'No music yet'], ['library/artists', 'No music yet'], ['favorites', 'No favorites yet'], ['recent', 'Nothing played yet'], ['search', 'There is no music to search yet.'], ['playlists', 'You have no playlists yet.']]) {
    await page((_, x) => { location.hash = `#/${x}`; }, h); await until((_, x) => document.querySelector('.empty')?.textContent.includes(x), t, 2000, t); }
  assert.ok(await page(() => document.getElementById('mini').hidden)); await click('Settings', '#tabs'); await shot('settings'); await click('Library', '#tabs'); await shot('empty');
  assert.equal(await page(() => localStorage.getItem('player.errors')), null);
});
const GOOD = ['Alpha.mp3', 'Bravo.mp3', 'Charlie.mp3', 'Delta.mp3', 'long.flac', 'Some Artist - Untagged.wav'];
await test('import: mp3 with artwork, flac, wav; the fake file is reported', async () => {
  await pickFiles([...GOOD, 'fake.mp3']); await until(() => document.querySelector('dialog')?.textContent.includes('Import finished with problems'), 'finished', 30000);
  assert.equal(await page(() => document.querySelectorAll('.failures li').length), 1); await shot('import'); await click('Done'); assert.equal((await st()).size, 6);
}, 'codecs');
if (!codecs) {
  await test('import without a decoder: picker and dialog work, every file is refused with a reason, nothing is stored', async () => {
    await pickFiles([...GOOD, 'fake.mp3']); await until(() => document.querySelector('dialog')?.textContent.includes('Import finished with problems'), 'finished', 80000);
    const r = await page(() => [...document.querySelectorAll('.failures li')].map((x) => x.textContent)); assert.equal(r.length, 7); await shot('import'); await click('Done');
    assert.equal((await st()).size, 0); assert.equal(await page(async ({ db }) => (await db.getAll('files')).length), 0); return `\n       ${r[0]}\n       ${r[6]}`;
  });
}
/** Same steps as the importer (tags, artwork, storing) for the files in `input.files`, minus the decode probe. It stores plain buffers, file first, to stay clear of the hang tested further down. */
const SEED = async ({ library, db }, sel, secs) => {
  const { readMetadata, fromFileName, MIME } = await import('./js/import/metadata.js'); const { makeArtwork } = await import('./js/import/artwork.js'); const { fingerprint } = await import('./js/import/importer.js');
  for (const file of document.querySelector(sel).files) {
    const meta = await readMetadata(file); const name = fromFileName(file.name); const live = new Set(library.all().map((t) => t.artId));
    const art = meta.picture ? await makeArtwork(new Blob([meta.picture.data], { type: meta.picture.mime }), (id) => live.has(id)) : null;
    const t = { id: crypto.randomUUID(), fp: await fingerprint(file), title: meta.title || name.title, artist: meta.artist || name.artist || '', album: meta.album || '', albumArtist: '', trackNo: meta.trackNo || 0, discNo: 0, year: '', genre: '', duration: secs[file.name] ?? 4, size: file.size, mime: MIME[meta.kind], fileName: file.name, addedAt: Date.now(), favorite: 0, lastPlayedAt: 0, playCount: 0, artId: art?.id ?? null }; const buffer = await file.arrayBuffer();
    await db.tx(['tracks', 'files', 'art'], 'readwrite', (x) => { x.files.put({ id: t.id, buffer, type: t.mime }); if (art?.record) x.art.put(art.record); x.tracks.add(t); }); await library.load();
  }
  dispatchEvent(new Event('hashchange'));
};
const SECS = { 'long.flac': 40, 'Some Artist - Untagged.wav': 30 };
if (!codecs) {
  await test('tags and artwork read from real files (importer steps without the decode probe, stored by the test)', async () => {
    await page(() => { const i = document.createElement('input'); i.type = 'file'; i.multiple = true; i.id = 'seed'; document.body.append(i); });
    const el = await wd('POST', `${S}/element`, { using: 'css selector', value: '#seed' }); await wd('POST', `${S}/element/${el[EL]}/value`, { text: GOOD.map((n) => FX + n).join('\n') });
    await page(SEED, '#seed', SECS); await page(() => document.getElementById('seed').remove());
  });
}
await test('library shows tags and artwork; files read back from IndexedDB are byte-identical', async () => {
  const t = await page(({ library }) => library.sorted().map((x) => [x.title, x.artist, x.album, Math.round(x.duration), !!x.artId])); assert.equal(t.length, 6);
  assert.deepEqual(t.find((x) => x[0] === 'Alpha'), ['Alpha', 'Tone Band', 'Tones', 4, true]); assert.deepEqual(t.find((x) => x[0] === 'Untagged'), ['Untagged', 'Some Artist', '', 30, false]); assert.deepEqual(t.find((x) => x[0] === 'שיר ארוך'), ['שיר ארוך', 'זמר', 'אלבום', 40, false]);
  const sums = await page(async ({ db }) => { const out = {}; for (const tr of await db.getAll('tracks')) { const f = await db.get('files', tr.id); const d = new Uint8Array(await crypto.subtle.digest('SHA-256', await (f.blob ?? new Blob([f.buffer])).arrayBuffer())); out[tr.fileName] = [...d].map((b) => b.toString(16).padStart(2, '0')).join(''); } return out; });
  const { createHash } = await import('node:crypto'); for (const n of GOOD) assert.equal(sums[n], createHash('sha256').update(readFileSync(FX + n)).digest('hex'), n);
  await until(() => [...document.querySelectorAll('.track img')].filter((i) => i.naturalWidth === 132).length === 4, 'thumbnails'); assert.equal(await page(async ({ db }) => (await db.getAll('art')).length), 1); await shot('library');
});
if (!codecs) await test('a song that cannot be decoded: message, playing stops, no endless skipping', async () => {
  await clickSel('#view .track-main'); await until(() => [...document.querySelectorAll('.toast.error')].some((x) => /could not be played/.test(x.textContent)), 'message', 10000);
  await untilSt((x) => !x.playing, 'stops', 15000); const a = await st(); await sleep(1500); const b = await st(); assert.equal(a.idx, b.idx); assert.ok(!b.playing); await shot('undecodable'); return `media error code ${b.err}`;
});

await test('a message is only as tall as its text and leaves the app usable', async () => {
  await until(() => !document.querySelector('.toast'), 'earlier messages gone', 9000); await page(async () => { (await import('./js/ui/overlay.js')).toast('Hello'); }); await sleep(200); await shot('message');
  const r = await box('.toast'); const covered = await page(() => { const b = document.querySelector('#view .track-main').getBoundingClientRect(); return !!document.elementFromPoint(b.x + 100, b.y + 30).closest('.toast'); });
  assert.ok(r.h < 80 && !covered, `message is ${Math.round(r.h)} px tall at y=${Math.round(r.y)}, song row covered: ${covered}`);
});
if (failed.includes('a message is only as tall as its text and leaves the app usable')) { console.log('     (the remaining tests run with #toasts{height:auto} set by this script)'); await page(() => { document.getElementById('toasts').style.height = 'auto'; }); }

/* ---- playback, only with codecs ---- */
const playIt = (title) => page(({ player, library }, t) => { player.queue.repeat = 'all'; const l = library.sorted(); player.playTracks(l.map((x) => x.id), l.findIndex((x) => x.title === t)); }, title);
await test('play and pause by tapping', async () => {
  await clickSel('#view .track-main'); let s = await untilSt((x) => x.playing && x.t > 0.3, 'plays'); await click('Pause', '#mini'); s = await st(); assert.ok(s.paused); await sleep(400); assert.ok(Math.abs((await st()).t - s.t) < 0.05); await click('Play', '#mini'); await untilSt((x) => x.t > s.t + 0.2, 'resumes');
}, 'codecs');
await test('song end moves on by itself, without the ended event', async () => {
  await playIt('Alpha'); await page(() => { window.__ended = 0; document.querySelector('audio').addEventListener('ended', () => window.__ended++); });
  assert.ok((await untilSt((x) => x.title === 'Bravo' && x.t > 0.2, 'advance', 12000)).loop); await untilSt((x) => x.title === 'Charlie' && x.t > 0.2, 'advance again', 12000); assert.equal(await page(() => window.__ended), 0);
}, 'codecs');
await test('repeat one', async () => { await playIt('Bravo'); await page(({ player }) => { while (player.queue.repeat !== 'one') player.cycleRepeat(); }); await untilSt((x) => x.t > 3, 'near the end'); const s = await untilSt((x) => x.t < 1.5 && x.t > 0.1, 'starts again'); assert.equal(s.title, 'Bravo'); assert.ok(s.playing); }, 'codecs');
await test('rapid skips while playing end on the right song', async () => { /* Nine skips in one millisecond can deadlock GStreamer (gst_pad_set_active), which iOS does not use; so tap at a fast human pace. */ await playIt('Alpha'); await page(async ({ player }) => { for (let i = 0; i < 9; i++) { player.next(); await new Promise((r) => setTimeout(r, 110)); } }); const s = await untilSt((x) => x.playing && x.t > 0.3, 'plays'); assert.equal(s.idx, 3); const [a, b] = await page(({ player }) => [document.querySelector('audio').duration, player.track.duration]); assert.ok(Math.abs(a - b) < 0.2); }, 'codecs');
await test('seek of real audio', async () => { await playIt('שיר ארוך'); await untilSt((x) => x.t > 0.2 && x.dur > 39, 'long'); await page(({ player }) => { for (const t of [30, 5, 25]) player.seek(t); }); await untilSt((x) => x.t > 25.2 && x.t < 28, 'seeks'); }, 'codecs');

/* ---- queue, controls and dialogs: true with and without sound ---- */
await test('next and previous wrap around, also when tapped quickly (paused)', async () => {
  await sleep(700); await playIt('Alpha'); await untilSt((x) => x.t > 0.3, 'plays'); await page(({ player }) => player.pause()); await sleep(300); await clickSel('.mini-main'); const start = (await st()).idx;
  for (let i = 0; i < 8; i++) await click('Next song'); assert.equal((await st()).idx, (start + 8) % 6);
  await page(async ({ player }) => { for (let i = 0; i < 10; i++) { player.previous(); await new Promise((r) => setTimeout(r, 110)); } }); const s = await st(); assert.equal(s.idx, (((start - 2) % 6) + 6) % 6); assert.ok(!s.playing);
  await page(async ({ player }) => { for (let i = 0; i < 9; i++) { player.next(); await new Promise((r) => setTimeout(r, 110)); } }); assert.equal((await st()).idx, (s.idx + 9) % 6);
});
await test('progress bar tap, drag and player.seek set the position', async () => {
  await playIt('שיר ארוך'); await page(({ player }) => player.pause()); await sleep(600); const b = await box('dialog.full .bar'); const y = b.y + b.h / 2;
  await mouse([[b.x + b.w / 2, y]]); let s = await st(); assert.ok(Math.abs(s.pos - 20) < 0.5, `tap ${s.pos}`);
  await mouse([[b.x + b.w / 2, y], [b.x + b.w * 0.4, y], [b.x + b.w * 0.25, y]]); s = await st(); assert.ok(Math.abs(s.pos - 10) < 0.5, `drag ${s.pos}`);
  await page(({ player }) => player.seek(31)); s = await st(); assert.ok(Math.abs(s.pos - 31) < 0.3, `seek ${s.pos}`); assert.equal(await page(() => document.querySelector('.np-times span').textContent), '0:31'); await sleep(6500); await shot('nowplaying');
});
await test('media session metadata', async () => {
  await playIt('Alpha'); await page(({ player }) => player.pause()); const m = await until(() => { const x = navigator.mediaSession?.metadata; return x?.title === 'Alpha' && x.artwork[0]?.src.startsWith('data:image/jpeg') && [x.title, x.artist, x.album]; }, 'metadata'); assert.deepEqual(m, ['Alpha', 'Tone Band', 'Tones']);
});
await test('queue: drawn, dragged to reorder, action sheet, remove', async () => {
  await click('Show queue'); await sleep(200); assert.equal(await page(() => document.querySelectorAll('.np-queue .vrow').length), 6); await sleep(6500); await shot('queue');
  const names = () => page(({ player: p }) => p.queue.items.map((e) => p.resolve(e.trackId).title)); const n = await names();
  const g = await page((_, t) => { const r = [...document.querySelectorAll('.np-queue .vrow')].find((x) => x.querySelector('.title').textContent === t).querySelector('.grip').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }, n[1]);
  await mouse([g, [g[0], g[1] + 40], [g[0], g[1] + 90], [g[0], g[1] + 128]]); await sleep(150); assert.deepEqual(await names(), [n[0], n[2], n[3], n[1], ...n.slice(4)]);
  await click(`More options for ${n[2]}`); await sleep(100); await shot('actionsheet'); await click('Remove from queue'); await sleep(150); assert.equal((await st()).len, 5); await click('Hide queue');
});
await test('a message inside a dialog is visible on top and not blocked', async () => {
  await click('More options'); await click('Add to queue');
  const r = await until(() => { const t = [...document.querySelectorAll('.toast')].find((x) => x.textContent === 'Added to queue'); if (!t) return null; const b = t.getBoundingClientRect(); const hit = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2); return { inDialog: !!t.closest('dialog.full'), popover: document.getElementById('toasts').matches(':popover-open'), onTop: t.contains(hit), inside: b.left >= 0 && b.right <= innerWidth && b.bottom <= innerHeight, y: Math.round(b.y) }; }, 'toast', 3000);
  await shot('toast'); assert.ok(r.inDialog && r.popover && r.onTop && r.inside, JSON.stringify(r)); await click('Close player');
  await until(() => !document.querySelector('dialog') && document.getElementById('toasts').parentNode === document.body, 'toasts return to the page', 2000);
});
await test('text dialog: new playlist', async () => {
  await click('Playlists', '#tabs'); await page(async () => { (await import('./js/ui/tracks.js')).newPlaylist(); }); await sleep(100); const el = await wd('POST', `${S}/element`, { using: 'css selector', value: 'dialog input' });
  assert.ok(await page(() => document.activeElement.matches('dialog input'))); await wd('POST', `${S}/element/${el[EL]}/value`, { text: 'רשימה 1' }); await shot('prompt'); await click('Create'); await until(({ library }) => library.playlists()[0]?.name === 'רשימה 1', 'playlist');
});
await test('nothing is wider than the screen', async () => {
  for (const h of ['library/songs', 'library/albums', 'library/artists', 'playlists', 'search', 'settings']) { await page((_, x) => { location.hash = `#/${x}`; }, h); await sleep(120);
    const wide = await page(() => [...document.querySelectorAll('#app *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && (r.right > innerWidth + 1 || r.left < -1) && !e.closest('svg'); }).map((e) => e.className || e.tagName)); assert.deepEqual(wide, [], h); }
});
await test('import: a ZIP album goes in directly, stored whole and playable; a cut-off ZIP is reported', async () => {
  await pickFiles(['one.zip', 'broken.zip']); await until(() => document.querySelector('dialog')?.textContent.includes('Import finished with problems'), 'finished', 30000);
  const text = await page(() => document.querySelector('dialog').textContent); assert.match(text, /1 song added/); assert.match(text, /1 song already/); assert.match(text, /ZIP file is damaged/); await shot('zip'); await click('Done');
  await playIt('From Zip'); await untilSt((x) => x.title === 'From Zip' && x.t > 0.3, 'plays'); 
  assert.equal(await page(async ({ library, player }) => { player.pause(); const t = library.all().find((x) => x.title === 'From Zip'); const size = (await library.file(t.id)).size; await library.remove(t.id); player.queue.clear?.(); return size; }), readFileSync(FX + 'one/z.mp3').length);
  assert.equal((await st()).size, 6);
}, 'codecs');
await test('service worker active, all files saved; app starts with the server stopped', async () => {
  await page(() => navigator.serviceWorker.ready.then(() => true)); await load(); const s = await until(async () => { const { offlineState } = await import('./js/core/offline.js'); const x = await offlineState(); return x.ready && x; }, 'files saved', 15000);
  online = false; await srv.close(); srv = null; await assert.rejects(fetch(APP)); await load(); assert.equal((await st()).size, 6); assert.ok(await page(() => !!navigator.serviceWorker.controller)); await page(() => { location.hash = '#/library/songs'; }); await until(() => document.querySelector('.track img')?.naturalWidth, 'artwork offline'); await shot('offline'); return s.version;
});
// Expected entries: the fallback in a private window, where WebKit refuses blobs, and the fake file.
const unexpected = (list) => (list ?? []).filter((e) => !/^import:(store-retry|audio|unknown|zip)/.test(e.where) && (codecs || e.where !== 'playback'));
await test('no unexpected script errors in the app log', async () => { assert.deepEqual(unexpected(await page(() => JSON.parse(localStorage.getItem('player.errors')))), []); });
await wd('DELETE', S).catch(() => {}); srv ??= await serve(8140, docs); online = true; await open();
await test('Library.add stores a song with artwork, in a private (ephemeral) window', async () => {
  await page(() => { const i = document.createElement('input'); i.type = 'file'; i.id = 'one'; document.body.append(i); }); const el = await wd('POST', `${S}/element`, { using: 'css selector', value: '#one' }); await wd('POST', `${S}/element/${el[EL]}/value`, { text: `${FX}Alpha.mp3` });
  const r = await page(async ({ library }) => { // same call as Importer.#importOne; the private window refuses blobs, which must lead to the buffer fallback
    const file = document.querySelector('#one').files[0]; const blob = file.slice(0, file.size, 'audio/mpeg'); const art = { id: 'a', type: 'image/jpeg', full: new ArrayBuffer(8), thumb: new ArrayBuffer(8) };
    return Promise.race([library.add({ id: 'z', fp: 'z', title: 'Z', artist: '', album: '', duration: 1, size: file.size, mime: 'audio/mpeg', fileName: 'z', artId: 'a' }, blob, art).then(() => 'stored', (e) => `${e.name}: ${e.message}`), new Promise((ok) => { setTimeout(() => ok('still waiting after 6 s'), 6000); })]);
  }); assert.equal(r, 'stored');
});
await wd('DELETE', S).catch(() => {}); if (srv) await srv.close();

/* ---- Restart. An automated WebKitGTK window never keeps its data, so this part runs a normal window
   whose outer page holds the app in a frame and runs the commands it gets from this script. ---- */
srv = await serve(8140, docs); online = true;
function feed() { if (job && !job.sent && waiting) { job.sent = true; const w = waiting; waiting = null; w.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ fn: job.fn, args: job.args })); } }
const agent = (fn, ...args) => new Promise((ok, no) => { const t = setTimeout(() => { job = null; no(new Error('the page did not answer in 15 s')); }, 15000); job = { fn: String(fn), args, ok: (v) => { clearTimeout(t); ok(v); }, no: (e) => { clearTimeout(t); no(e); } }; feed(); });
const start = () => { waiting = null; return run(BROWSER, ['http://localhost:8142/agent']); };
let win = start(); let before;
const SNAP = async ({ player: p, library: l, db }, w) => ({ size: l.size, files: (await db.getAll('files')).length, kinds: [...new Set((await db.getAll('files')).map((f) => (f.blob ? `blob ${f.blob.size > 0}` : 'buffer')))].join(), art: (await db.getAll('art')).length, title: p.track?.title, order: p.queue.items.map((e) => p.resolve(e.trackId).title), idx: p.queue.index, repeat: p.queue.repeat, pos: Math.round(p.position * 10) / 10, playing: p.playing, sw: !!w.navigator.serviceWorker.controller, page: !!w.document.querySelector('.page'), mini: w.document.querySelector('#mini .title')?.textContent, errors: JSON.parse(w.localStorage.getItem('player.errors')) });
await test('restart of the browser keeps library, queue and position', async () => {
  await agent(async ({ library }, w, names, secs) => {
    const { fromFileName, MIME, readMetadata } = await import('/player/js/import/metadata.js'); const { makeArtwork } = await import('/player/js/import/artwork.js');
    for (const n of names) { const buf = await (await fetch('/agent/fx/' + encodeURIComponent(n))).arrayBuffer(); const file = new w.File([buf], n); const m = await readMetadata(file); const mime = MIME[m.kind]; const nm = fromFileName(n);
      const art = m.picture ? await makeArtwork(new Blob([m.picture.data], { type: m.picture.mime }), (id) => library.all().some((t) => t.artId === id)) : null;
      await library.add({ id: crypto.randomUUID(), fp: n, title: m.title || nm.title, artist: m.artist || nm.artist || '', album: m.album || '', albumArtist: '', trackNo: m.trackNo || 0, discNo: 0, year: '', genre: '', duration: secs[n] ?? 4, size: file.size, mime, fileName: n, addedAt: Date.now(), favorite: 0, lastPlayedAt: 0, playCount: 0, artId: art?.id ?? null }, file.slice(0, file.size, mime), art?.record); }
  }, GOOD, SECS);
  await agent(async ({ player, library }) => { const l = library.sorted(); player.queue.repeat = 'all'; player.playTracks(l.map((x) => x.id), l.findIndex((x) => x.duration > 35)); player.pause(); await new Promise((r) => setTimeout(r, 800)); player.seek(12); await new Promise((r) => setTimeout(r, 1500)); });
  before = await agent(SNAP); assert.equal(before.size, 6); assert.ok(Math.abs(before.pos - 12) < 0.3, JSON.stringify(before)); await stop(win); win = start(); const after = await agent(SNAP);
  for (const k of ['size', 'files', 'kinds', 'art', 'title', 'order', 'idx', 'repeat', 'mini']) assert.deepEqual(after[k], k === 'mini' ? before.title : before[k], k); assert.ok(Math.abs(after.pos - 12) < 0.3, `position ${after.pos}`); assert.ok(!after.playing); return `${after.size} songs, "${after.title}" at ${after.pos} s, stored as ${after.kinds}, artwork ${after.art}`;
});
await test('restart with the server stopped: app and library open offline', async () => {
  await agent(async (_, w) => { await w.navigator.serviceWorker.ready; }); await sleep(1500); await stop(win); online = false; await srv.close(); srv = null; win = start();
  const s = await agent(SNAP); assert.ok(s.sw && s.page, JSON.stringify(s)); assert.equal(s.size, 6); assert.deepEqual(unexpected(s.errors), []);
});
await stop(win); front.closeAllConnections(); front.close(); if (srv) await srv.close(); for (const p of [...kids]) await stop(p);
await sleep(500); rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
console.log(`\n${pass} passed, ${failed.length} failed, ${skipped.length} skipped`); process.exit(failed.length ? 1 : 0);
