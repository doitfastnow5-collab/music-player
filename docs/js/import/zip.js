/** Reads songs out of a ZIP one at a time, so a whole album never has to fit in memory. */

const TYPES = {
  mp3: 'audio/mpeg', m4a: 'audio/mp4', m4b: 'audio/mp4', mp4: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac', wav: 'audio/wav',
  aif: 'audio/aiff', aiff: 'audio/aiff', caf: 'audio/x-caf', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg',
};
const MAX_DIRECTORY = 64 * 1024 * 1024;

export class ZipError extends Error { name = 'ImportError'; }

export const isZip = (file) => /\.zip$/i.test(file.name) || /^application\/(x-)?zip(-compressed)?$/.test(file.type);

const view = async (file, from, to) => new DataView(await file.slice(from, to).arrayBuffer());
const damaged = () => new ZipError('The ZIP file is damaged or was not downloaded completely.');

/** Lists the songs in a ZIP. Each has a name and open(), which unpacks and verifies that one song. */
export async function songsInZip(file) {
  const dir = await directory(file);
  const songs = [];
  let at = 0;
  for (let i = 0; i < dir.count; i++) {
    if (at + 46 > dir.view.byteLength || dir.view.getUint32(at, true) !== 0x02014b50) throw damaged();
    const v = dir.view;
    const nameEnd = at + 46 + v.getUint16(at + 28, true);
    const extraEnd = nameEnd + v.getUint16(at + 30, true);
    const next = extraEnd + v.getUint16(at + 32, true);
    if (next > v.byteLength) throw damaged();
    const flags = v.getUint16(at + 8, true);
    const e = {
      flags, method: v.getUint16(at + 10, true), crc: v.getUint32(at + 16, true),
      packed: v.getUint32(at + 20, true), size: v.getUint32(at + 24, true), offset: v.getUint32(at + 42, true),
    };
    readZip64(v, nameEnd, extraEnd, e);
    const path = decodeName(new Uint8Array(v.buffer, v.byteOffset + at + 46, nameEnd - at - 46), flags);
    const name = path.split(/[/\\]/).pop();
    const type = TYPES[name.split('.').pop().toLowerCase()];
    // Covers, booklets and the hidden files that a Mac adds are not songs.
    if (type && !name.startsWith('.') && !path.startsWith('__MACOSX/')) {
      songs.push({ path, name, open: () => unpack(file, e, name, type, dir.shift) });
    }
    at = next;
  }
  const order = new Intl.Collator(undefined, { numeric: true });
  return songs.sort((a, b) => order.compare(a.path, b.path));
}

/** Finds the list of contents, which a ZIP keeps at its end. */
async function directory(file) {
  const tailAt = Math.max(0, file.size - 65557);
  const tail = await view(file, tailAt, file.size);
  let i = tail.byteLength - 22;
  while (i >= 0 && !(tail.getUint32(i, true) === 0x06054b50 && i + 22 + tail.getUint16(i + 20, true) <= tail.byteLength)) i--;
  if (i < 0) throw damaged();
  let count = tail.getUint16(i + 10, true);
  let size = tail.getUint32(i + 12, true);
  let offset = tail.getUint32(i + 16, true);
  let end = tailAt + i;
  if (count === 0xffff || size === 0xffffffff || offset === 0xffffffff) {
    const loc = i >= 20 && tail.getUint32(i - 20, true) === 0x07064b50 ? Number(tail.getBigUint64(i - 12, true)) : -1;
    if (loc >= 0) {
      const z = await view(file, loc, loc + 56);
      if (z.byteLength < 56 || z.getUint32(0, true) !== 0x06064b50) throw damaged();
      count = Number(z.getBigUint64(32, true));
      size = Number(z.getBigUint64(40, true));
      offset = Number(z.getBigUint64(48, true));
      end = loc;
    }
  }
  // Extra bytes in front of the ZIP move everything by the same distance.
  const shift = end - size - offset;
  if (shift < 0 || size > MAX_DIRECTORY) throw damaged();
  return { count, shift, view: await view(file, offset + shift, end) };
}

function readZip64(v, at, end, e) {
  while (at + 4 <= end) {
    const id = v.getUint16(at, true);
    const stop = at + 4 + v.getUint16(at + 2, true);
    if (id === 1) {
      let p = at + 4;
      for (const key of ['size', 'packed', 'offset']) {
        if (e[key] !== 0xffffffff) continue;
        if (p + 8 > Math.min(stop, end)) throw damaged();
        e[key] = Number(v.getBigUint64(p, true));
        p += 8;
      }
    }
    at = stop;
  }
}

/** Old ZIP programs do not mark the alphabet; then Hebrew letters are in the DOS code page. */
function decodeName(bytes, flags) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { /* not UTF-8 */ }
  if (flags & 0x800) return new TextDecoder().decode(bytes);
  return String.fromCharCode(...[...bytes].map((b) => (b < 0x80 ? b : b <= 0x9a ? 0x5d0 + b - 0x80 : 0x5f)));
}

async function unpack(file, e, name, type, shift) {
  if (e.flags & 1) throw new ZipError('This ZIP is locked with a password.');
  if (e.method !== 0 && e.method !== 8) throw new ZipError('This ZIP is packed in an unusual way. Open it in the Files app, then import the songs.');
  const at = e.offset + shift;
  const head = await view(file, at, at + 30);
  if (head.byteLength < 30 || head.getUint32(0, true) !== 0x04034b50) throw damaged();
  const start = at + 30 + head.getUint16(26, true) + head.getUint16(28, true);
  let stream = file.slice(start, start + e.packed).stream();
  if (e.method === 8) {
    let inflate;
    try { inflate = new DecompressionStream('deflate-raw'); } catch {
      throw new ZipError('This iPhone cannot open this ZIP here. Tap it in the Files app, then import the songs.');
    }
    stream = stream.pipeThrough(inflate);
  }
  const reader = stream.getReader();
  const parts = [];
  let size = 0;
  let crc = -1;
  for (;;) {
    let step;
    try { step = await reader.read(); } catch (err) {
      if (err?.name === 'NotReadableError' || err?.name === 'NotFoundError') throw err;
      throw damaged();
    }
    if (step.done) break;
    size += step.value.length;
    if (size > e.size) { reader.cancel().catch(() => {}); throw damaged(); }
    crc = crc32(step.value, crc);
    parts.push(step.value);
  }
  if (size !== e.size || (~crc >>> 0) !== e.crc) throw damaged();
  return new File(parts, name, { type });
}

const TABLE = Int32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1;
  return n;
});
function crc32(bytes, crc) {
  for (let i = 0; i < bytes.length; i++) crc = TABLE[(crc ^ bytes[i]) & 255] ^ (crc >>> 8);
  return crc;
}
