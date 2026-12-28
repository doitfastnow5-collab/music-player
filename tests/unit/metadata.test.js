import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fromFileName, readMetadata } from '../../docs/js/import/metadata.js';

const dir = mkdtempSync(join(tmpdir(), 'tags-'));
const ff = (...a) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...a]);
const read = (n) => readMetadata(new Blob([readFileSync(join(dir, n))]));
const tags = ['-metadata', 'title=שיר בדיקה', '-metadata', 'artist=Test Ärtist', '-metadata', 'album=Album 1', '-metadata', 'track=4/12', '-metadata', 'date=2019', '-metadata', 'genre=Pop'];
const tone = ['-f', 'lavfi', '-i', 'sine=440:duration=1'];
before(() => {
  ff('-f', 'lavfi', '-i', 'color=red:s=300x200', '-frames:v', '1', join(dir, 'c.jpg'));
  const art = ['-i', join(dir, 'c.jpg'), '-map', '0:a', '-map', '1:v', '-c:v', 'copy', '-disposition:v', 'attached_pic'];
  ff(...tone, ...art, ...tags, '-id3v2_version', '3', join(dir, 'v3.mp3'));
  ff(...tone, ...art, ...tags, '-id3v2_version', '4', join(dir, 'v4.mp3'));
  ff(...tone, ...art, ...tags, '-c:a', 'aac', join(dir, 'a.m4a'));
  ff(...tone, ...art, ...tags, '-c:a', 'aac', '-movflags', '+faststart', join(dir, 'fast.m4a'));
  ff(...tone, ...art, ...tags, join(dir, 'a.flac'));
  ff(...tone, ...tags, '-c:a', 'libopus', join(dir, 'a.opus'));
  ff(...tone, ...tags, '-c:a', 'libvorbis', join(dir, 'a.ogg'));
  ff(...tone, ...tags, join(dir, 'a.wav'));
  ff(...tone, '-map_metadata', '-1', '-id3v2_version', '0', '-write_xing', '0', join(dir, 'bare.mp3'));
});
for (const f of ['v3.mp3', 'v4.mp3', 'a.m4a', 'fast.m4a', 'a.flac', 'a.opus', 'a.ogg']) {
  test(`tags of ${f}`, async () => {
    const m = await read(f);
    assert.deepEqual([m.title, m.artist, m.album, m.trackNo, m.year, m.genre], ['שיר בדיקה', 'Test Ärtist', 'Album 1', 4, '2019', 'Pop']);
    if (!/opus|ogg/.test(f)) assert.deepEqual(Buffer.from(m.picture.data), readFileSync(join(dir, 'c.jpg')));
  });
}
test('wav tags', async () => { const m = await read('a.wav'); assert.equal(m.kind, 'wav'); assert.equal(m.title, 'שיר בדיקה'); });
test('untagged mp3', async () => { const m = await read('bare.mp3'); assert.equal(m.kind, 'mp3'); assert.equal(m.title, ''); });

const audio = () => readFileSync(join(dir, 'bare.mp3'));
const frame = (id, body, v4) => { const h = Buffer.alloc(10); h.write(id); const n = body.length; if (v4) for (let i = 0; i < 4; i++) h[4 + i] = (n >> (21 - 7 * i)) & 127; else h.writeUInt32BE(n, 4); return Buffer.concat([h, body]); };
const id3 = (ver, body, flags = 0) => { const h = Buffer.from([0x49, 0x44, 0x33, ver, 0, flags, 0, 0, 0, 0]); const n = body.length; for (let i = 0; i < 4; i++) h[6 + i] = (n >> (21 - 7 * i)) & 127; return h; };
const file = (ver, body, flags) => new Blob([id3(ver, body, flags), body, audio()]);
const cp1255 = (s) => Buffer.from([...s].map((c) => { const n = c.codePointAt(0); return n >= 0x5d0 && n <= 0x5ea ? n - 0x5d0 + 0xe0 : n; }));

test('old Hebrew tags (Windows-1255) in ID3v2 and ID3v1', async () => {
  const m = await readMetadata(file(3, frame('TIT2', Buffer.concat([Buffer.from([0]), cp1255('שלום עולם')]))));
  assert.equal(m.title, 'שלום עולם');
  const v1 = Buffer.alloc(128); v1.write('TAG'); cp1255('ירושלים').copy(v1, 3); v1[126] = 7;
  const n = await readMetadata(new Blob([audio(), v1])); assert.equal(n.title, 'ירושלים'); assert.equal(n.trackNo, 7);
});
test('Western accents stay Western', async () => {
  const m = await readMetadata(file(3, frame('TIT2', Buffer.from('\0Café déjà vu Beyoncé', 'latin1')))); assert.equal(m.title, 'Café déjà vu Beyoncé');
});
test('v2.4 several artists, v2.2 frames, UTF-16 and unsynchronisation', async () => {
  let m = await readMetadata(file(4, frame('TPE1', Buffer.from('\x03One\0Two'), true))); assert.equal(m.artist, 'One, Two');
  const b = Buffer.from('\0Old one'); m = await readMetadata(file(2, Buffer.concat([Buffer.from('TT2'), Buffer.from([0, 0, b.length]), b]))); assert.equal(m.title, 'Old one');
  const u16 = Buffer.concat([Buffer.from([1, 0xff, 0xfe]), Buffer.from('אב', 'utf16le')]);
  m = await readMetadata(file(3, frame('TIT2', u16))); assert.equal(m.title, 'אב');
  const plain = frame('TIT2', Buffer.concat([Buffer.from([1, 0xff, 0xfe]), Buffer.from('ab', 'utf16le')]));
  const un = Buffer.from([...plain].flatMap((x) => (x === 0xff ? [0xff, 0] : [x])));
  m = await readMetadata(file(3, un, 0x80)); assert.equal(m.title, 'ab');
});
test('damaged and foreign files never hang or crash the reader', async () => {
  let seed = 3; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (const f of ['v3.mp3', 'v4.mp3', 'a.m4a', 'a.flac', 'a.ogg', 'a.wav']) {
    const src = readFileSync(join(dir, f));
    for (let i = 0; i < 60; i++) {
      const b = Buffer.from(src); for (let k = 0; k < 12; k++) b[Math.floor(rnd() * Math.min(b.length, 900))] = Math.floor(rnd() * 256);
      const t = Date.now();
      await readMetadata(new Blob([b.subarray(0, Math.floor(rnd() * b.length) + 1)])).catch((e) => assert.ok(e instanceof Error));
      assert.ok(Date.now() - t < 2000);
    }
  }
  for (const s of ['', 'x', 'hello world, not audio', 'ID3']) assert.equal((await readMetadata(new Blob([s]))).title, '');
});
test('file names', () => {
  assert.deepEqual(fromFileName('03 - Artist - My Song.mp3'), { trackNo: 3, artist: 'Artist', title: 'My Song' });
  assert.deepEqual(fromFileName('99 Red Balloons.mp3'), { trackNo: 0, artist: '', title: '99 Red Balloons' });
  assert.deepEqual(fromFileName('01 Intro.m4a'), { trackNo: 1, artist: '', title: 'Intro' });
  assert.deepEqual(fromFileName('עומר אדם – שיר.mp3'), { trackNo: 0, artist: 'עומר אדם', title: 'שיר' });
  assert.equal(fromFileName('1999.mp3').title, '1999');
  assert.equal(fromFileName('50 Cent - Song.mp3').artist, '50 Cent');
});
