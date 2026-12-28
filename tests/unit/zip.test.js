import test from 'node:test';
import assert from 'node:assert/strict';
import { crc32, deflateRawSync } from 'node:zlib';
import { isZip, songsInZip } from '../../docs/js/import/zip.js';

const u16 = (n) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
const u64 = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
function zip(entries, { zip64 = false, prefix = Buffer.alloc(0), comment = '' } = {}) {
  const body = []; const dir = []; let at = 0;
  for (const e of entries) {
    const data = Buffer.from(e.data ?? ''); const name = Buffer.isBuffer(e.name) ? e.name : Buffer.from(e.name);
    const packed = e.store ? data : deflateRawSync(data); const method = e.method ?? (e.store ? 0 : 8); const crc = e.crc ?? crc32(data); const flags = e.flags ?? 0x808;
    // Sizes only after the data (streaming ZIPs, as shops make them), so the reader must use the directory.
    const local = Buffer.concat([u32(0x04034b50), u16(20), u16(flags), u16(method), u32(0), u32(0), u32(0), u32(0), u16(name.length), u16(4), name, u32(0), packed, u32(0x08074b50), u32(crc), u32(packed.length), u32(data.length)]);
    const extra = zip64 ? Buffer.concat([u16(1), u16(24), u64(data.length), u64(packed.length), u64(at)]) : Buffer.alloc(0);
    const n = (x) => u32(zip64 ? 0xffffffff : x);
    dir.push(Buffer.concat([u32(0x02014b50), u16(20), u16(20), u16(flags), u16(method), u32(0), u32(crc), n(packed.length), n(data.length), u16(name.length), u16(extra.length), u16(0), u16(0), u16(0), u32(0), n(at), name, extra]));
    body.push(local); at += local.length;
  }
  const d = Buffer.concat(dir); const tail = [];
  if (zip64) tail.push(u32(0x06064b50), u64(44), u16(45), u16(45), u32(0), u32(0), u64(entries.length), u64(entries.length), u64(d.length), u64(at), u32(0x07064b50), u32(0), u64(at + d.length), u32(1));
  tail.push(u32(0x06054b50), u16(0), u16(0), u16(zip64 ? 0xffff : entries.length), u16(zip64 ? 0xffff : entries.length), u32(zip64 ? 0xffffffff : d.length), u32(zip64 ? 0xffffffff : at), u16(comment.length), Buffer.from(comment));
  return new File([prefix, ...body, d, ...tail], 'a.zip');
}
const text = async (s) => (await s.open()).text();
const big = 'song '.repeat(60000);

test('songs come out intact and in order; other files are left out', async () => {
  for (const o of [{}, { zip64: true }, { prefix: Buffer.from('junk before') }, { comment: 'hello' }]) {
    const songs = await songsInZip(zip([{ name: 'Album/' }, { name: 'Album/10 Ten.mp3', data: big }, { name: 'Album/2 שיר.MP3', data: 'two', store: true }, { name: 'cover.jpg', data: 'x' }, { name: '__MACOSX/Album/._2 שיר.mp3', data: 'x' }, { name: 'Album/._x.mp3', data: 'x' }], o));
    assert.deepEqual(songs.map((s) => s.name), ['2 שיר.MP3', '10 Ten.mp3']);
    assert.equal(await text(songs[0]), 'two'); assert.equal(await text(songs[1]), big);
    assert.equal((await songs[1].open()).type, 'audio/mpeg');
  }
});
test('Hebrew names from old ZIP programs', async () => {
  const [s] = await songsInZip(zip([{ name: Buffer.from([0x99, 0x89, 0x98, 0x2e, 0x6d, 0x70, 0x33]), data: 'x', flags: 8 }]));
  assert.equal(s.name, 'שיר.mp3');
});
test('damaged, cut off, locked and unusual ZIPs are refused with a reason', async () => {
  const good = zip([{ name: 'a.mp3', data: big }]);
  await assert.rejects(songsInZip(good.slice(0, good.size - 30)), /damaged/);
  await assert.rejects(songsInZip(new File(['not a zip'], 'x.zip')), /damaged/);
  await assert.rejects(songsInZip(new File([], 'x.zip')), /damaged/);
  const open = async (e) => (await songsInZip(zip([{ name: 'a.mp3', data: big, ...e }])))[0].open();
  await assert.rejects(open({ crc: 1 }), /damaged/); await assert.rejects(open({ crc: 1, store: true }), /damaged/);
  await assert.rejects(open({ flags: 0x809 }), /password/); await assert.rejects(open({ method: 14 }), /unusual/);
  assert.deepEqual(await songsInZip(zip([])), []);
});
test('ZIPs are recognised by name or type', () => {
  assert.ok(isZip(new File([], 'A.ZIP'))); assert.ok(isZip(new File([], 'x', { type: 'application/zip' }))); assert.ok(!isZip(new File([], 'zip.mp3', { type: 'audio/mpeg' })));
});
