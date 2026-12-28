/**
 * Reads title, artist, album, artwork and more from audio files, entirely on the device.
 * Supports MP3 (ID3v1, v2.2-2.4), M4A/MP4, FLAC, Ogg Vorbis/Opus, WAV and AIFF.
 * Only the needed parts of the file are read, so large files do not fill the memory.
 */
const MAX_TAG = 40 * 1024 * 1024;

export async function readMetadata(file) {
  const out = { kind: null, title: '', artist: '', album: '', albumArtist: '', trackNo: 0, discNo: 0, year: '', genre: '', picture: null };
  const head = await bytes(file, 0, 16);
  const sig = ascii(head, 0, 4);
  if (sig.startsWith('ID3')) {
    const size = 10 + syncsafe(head, 6) + (head[5] & 0x10 ? 10 : 0);
    parseId3(await bytes(file, 0, Math.min(size, MAX_TAG)), out);
    const next = await bytes(file, size, 4);
    out.kind = ascii(next, 0, 4) === 'fLaC' ? 'flac' : isAdts(next) ? 'aac' : 'mp3';
    if (out.kind === 'flac') await parseFlac(file, size, out);
    else if (out.kind === 'mp3') await parseId3v1(file, out);
  } else if (sig === 'fLaC') { out.kind = 'flac'; await parseFlac(file, 0, out);
  } else if (sig === 'OggS') { out.kind = 'ogg'; await parseOgg(file, out);
  } else if (ascii(head, 4, 4) === 'ftyp') { out.kind = 'mp4'; await parseMp4(file, out);
  } else if (sig === 'RIFF' && ascii(head, 8, 4) === 'WAVE') { out.kind = 'wav'; await parseChunks(file, out, true);
  } else if (sig === 'FORM' && /^AIF[FC]$/.test(ascii(head, 8, 4))) { out.kind = 'aiff'; await parseChunks(file, out, false);
  } else if (isAdts(head)) { out.kind = 'aac';
  } else if (head[0] === 0xff && (head[1] & 0xe0) === 0xe0 && (head[1] & 0x06)) { out.kind = 'mp3'; await parseId3v1(file, out);
  } else if (sig === 'caff') { out.kind = 'caf';
  } else if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) { out.kind = 'webm'; }
  for (const k of ['title', 'artist', 'album', 'albumArtist', 'year', 'genre']) out[k] = clean(out[k]);
  out.year = out.year.match(/\d{4}/)?.[0] ?? '';
  return out;
}

export const MIME = {
  mp3: 'audio/mpeg', aac: 'audio/aac', mp4: 'audio/mp4', flac: 'audio/flac', ogg: 'audio/ogg',
  wav: 'audio/wav', aiff: 'audio/aiff', caf: 'audio/x-caf', webm: 'audio/webm',
};

/** "03 - Artist - Title.mp3" gives artist and title when the file has no tags. */
export function fromFileName(name) {
  const base = name.replace(/\.[^.]{1,5}$/, '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  // Only "01 Title" and "1 - Title" / "1. Title" count as track numbers, so "99 Red Balloons" stays whole.
  const m = base.match(/^(0\d{1,2}|\d{1,3}(?=\s*[-.)]))\s*[-.)]?\s*(?=\D)(.+)$/u);
  const rest = m ? m[2] : base;
  const parts = rest.split(/\s+[-–—]\s+/);
  return {
    trackNo: m ? Number(m[1]) : 0,
    artist: parts.length > 1 ? parts[0].trim() : '',
    title: (parts.length > 1 ? parts.slice(1).join(' - ') : rest).trim() || name,
  };
}

/* ---------- byte helpers ---------- */
const bytes = async (file, start, len) => new Uint8Array(await file.slice(start, start + len).arrayBuffer());
const ascii = (b, o, n) => String.fromCharCode(...b.subarray(o, o + n));
const u32 = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
const u32le = (b, o) => ((b[o + 3] << 24) | (b[o + 2] << 16) | (b[o + 1] << 8) | b[o]) >>> 0;
const u24 = (b, o) => (b[o] << 16) | (b[o + 1] << 8) | b[o + 2];
const syncsafe = (b, o) => ((b[o] & 127) << 21) | ((b[o + 1] & 127) << 14) | ((b[o + 2] & 127) << 7) | (b[o + 3] & 127);
const isAdts = (b) => b[0] === 0xff && (b[1] & 0xf6) === 0xf0;
const clean = (s) => String(s ?? '').replace(/[\u0000-\u001f\ufeff]+/g, ' ').trim().slice(0, 500);
const utf8 = (b) => new TextDecoder().decode(b);
const firstNumber = (s) => parseInt(s, 10) || 0;

/** Old tags without a declared encoding: try UTF-8, then Hebrew (Windows-1255), then Western. */
function legacy(b) {
  if (!b.some((c) => c > 127)) return utf8(b);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { /* not UTF-8 */ }
  let high = 0; let hebrew = 0; let run = 0; let best = 0;
  for (const c of b) {
    if (c > 127) high++;
    if (c >= 0xe0 && c <= 0xfa) { hebrew++; best = Math.max(best, ++run); } else run = 0;
  }
  return new TextDecoder(best >= 2 && hebrew / high >= 0.85 ? 'windows-1255' : 'windows-1252').decode(b);
}

/* ---------- ID3 ---------- */
const FRAMES = {
  TIT2: 'title', TT2: 'title', TPE1: 'artist', TP1: 'artist', TALB: 'album', TAL: 'album', TPE2: 'albumArtist', TP2: 'albumArtist',
  TRCK: 'trackNo', TRK: 'trackNo', TPOS: 'discNo', TPA: 'discNo', TDRC: 'year', TYER: 'year', TYE: 'year', TCON: 'genre', TCO: 'genre',
};

function unsync(b) {
  const out = new Uint8Array(b.length);
  let n = 0;
  for (let i = 0; i < b.length; i++) {
    out[n++] = b[i];
    if (b[i] === 0xff && b[i + 1] === 0) i++;
  }
  return out.subarray(0, n);
}

function parseId3(tag, out) {
  const ver = tag[3];
  if (ver < 2 || ver > 4) return;
  let b = tag.subarray(10);
  if (tag[5] & 0x80 && ver < 4) b = unsync(b);
  let p = 0;
  if (tag[5] & 0x40 && ver > 2) p = ver === 4 ? syncsafe(b, 0) : u32(b, 0) + 4;
  const idLen = ver === 2 ? 3 : 4;
  const headLen = ver === 2 ? 6 : 10;
  const validId = (o) => o >= b.length - headLen || b[o] === 0 || /^[A-Z][A-Z0-9]+$/.test(ascii(b, o, idLen));
  while (p + headLen <= b.length && b[p] !== 0) {
    const id = ascii(b, p, idLen);
    if (!/^[A-Z][A-Z0-9]+$/.test(id)) break;
    let size;
    if (ver === 2) size = u24(b, p + 3);
    else if (ver === 3) size = u32(b, p + 4);
    else {
      size = syncsafe(b, p + 4);
      // iTunes writes plain sizes in v2.4 tags; use whichever lands on a valid frame.
      const plain = u32(b, p + 4);
      if (plain !== size && !validId(p + 10 + size) && validId(p + 10 + plain)) size = plain;
    }
    const flags = ver === 2 ? 0 : b[p + 9];
    let data = b.subarray(p + headLen, p + headLen + size);
    p += headLen + size;
    if (!size) continue;
    if (ver === 4) {
      if (flags & 0x0c) continue; // compressed or encrypted
      if (flags & 0x01) data = data.subarray(4);
      if (flags & 0x02 || tag[5] & 0x80) data = unsync(data);
    } else if (ver === 3 && flags & 0xc0) continue;
    const key = FRAMES[id];
    if (key) {
      const values = id3Text(data[0], data.subarray(1)).split('\0').map((s) => s.trim()).filter(Boolean);
      const v = key === 'artist' ? values.join(', ') : values[0] ?? '';
      if (key === 'trackNo' || key === 'discNo') out[key] ||= firstNumber(v);
      else if (key === 'genre') out.genre ||= genre(v);
      else out[key] ||= v;
    } else if (id === 'APIC' || id === 'PIC') readApic(data, ver, out);
  }
}

function id3Text(enc, b) {
  if (enc === 1) {
    // Every value may carry its own byte order mark.
    const be = b[0] === 0xfe && b[1] === 0xff;
    return new TextDecoder(be ? 'utf-16be' : 'utf-16le').decode(b).replace(/\ufeff/g, '');
  }
  if (enc === 2) return new TextDecoder('utf-16be').decode(b);
  if (enc === 3) return utf8(b);
  return legacy(b);
}

function readApic(d, ver, out) {
  const enc = d[0];
  let p = 1;
  let mime;
  if (ver === 2) { mime = ascii(d, 1, 3); p = 4; } else {
    const end = d.indexOf(0, 1);
    if (end < 0) return;
    mime = ascii(d, 1, end - 1);
    p = end + 1;
  }
  if (mime === '-->') return;
  const type = d[p++];
  if (enc === 1 || enc === 2) {
    while (p + 1 < d.length && (d[p] || d[p + 1])) p += 2;
    p += 2;
  } else {
    while (p < d.length && d[p]) p++;
    p += 1;
  }
  setPicture(out, d.subarray(p), type);
}

/** Front covers (type 3) win over any other picture. */
function setPicture(out, data, type = 0) {
  if (data.length < 32 || (out.picture && !(type === 3 && out.picture.type !== 3))) return;
  const mime = data[0] === 0x89 ? 'image/png' : data[0] === 0x47 ? 'image/gif'
    : ascii(data, 8, 4) === 'WEBP' ? 'image/webp' : data[0] === 0x42 && data[1] === 0x4d ? 'image/bmp' : 'image/jpeg';
  out.picture = { mime, type, data: data.slice() };
}

async function parseId3v1(file, out) {
  if (file.size < 128) return;
  const b = await bytes(file, file.size - 128, 128);
  if (ascii(b, 0, 3) !== 'TAG') return;
  const field = (o, n) => {
    const s = b.subarray(o, o + n);
    const end = s.indexOf(0);
    return legacy(end < 0 ? s : s.subarray(0, end)).trim();
  };
  out.title ||= field(3, 30);
  out.artist ||= field(33, 30);
  out.album ||= field(63, 30);
  out.year ||= field(93, 4);
  if (!b[125] && b[126]) out.trackNo ||= b[126];
  out.genre ||= GENRES[b[127]] ?? '';
}

function genre(v) {
  const m = v.match(/^\((\d+)\)(.*)$/) ?? v.match(/^(\d+)$/);
  return m ? m[2] || GENRES[Number(m[1])] || '' : v;
}

/* ---------- FLAC / Vorbis comments ---------- */
async function parseFlac(file, base, out) {
  let p = base + 4;
  for (let i = 0; i < 128; i++) {
    const h = await bytes(file, p, 4);
    if (h.length < 4) return;
    const type = h[0] & 0x7f;
    const len = u24(h, 1);
    if (type === 4) vorbisComments(await bytes(file, p + 4, len), out);
    if (type === 6) flacPicture(await bytes(file, p + 4, len), out);
    if (h[0] & 0x80) return;
    p += 4 + len;
  }
}

function flacPicture(b, out) {
  const type = u32(b, 0);
  let p = 4;
  p += 4 + u32(b, p); // mime
  p += 4 + u32(b, p); // description
  p += 16;
  const len = u32(b, p);
  setPicture(out, b.subarray(p + 4, p + 4 + len), type);
}

const VORBIS = {
  TITLE: 'title', ARTIST: 'artist', ALBUM: 'album', ALBUMARTIST: 'albumArtist', 'ALBUM ARTIST': 'albumArtist',
  DATE: 'year', YEAR: 'year', GENRE: 'genre', TRACKNUMBER: 'trackNo', DISCNUMBER: 'discNo',
};

function vorbisComments(b, out) {
  let p = 4 + u32le(b, 0);
  let n = u32le(b, p);
  p += 4;
  const artists = [];
  while (n-- > 0 && p + 4 <= b.length) {
    const len = u32le(b, p);
    p += 4;
    const c = b.subarray(p, p + len);
    p += len;
    const eq = c.indexOf(61);
    if (eq < 1) continue;
    const name = ascii(c, 0, Math.min(eq, 64)).toUpperCase();
    const value = c.subarray(eq + 1);
    if (name === 'METADATA_BLOCK_PICTURE') {
      try { flacPicture(Uint8Array.from(atob(utf8(value).trim()), (x) => x.charCodeAt(0)), out); } catch { /* damaged picture */ }
      continue;
    }
    const key = VORBIS[name];
    if (!key) continue;
    const v = utf8(value).trim();
    if (key === 'artist') artists.push(v);
    else if (key === 'trackNo' || key === 'discNo') out[key] ||= firstNumber(v);
    else out[key] ||= v;
  }
  out.artist ||= artists.join(', ');
}

async function parseOgg(file, out) {
  // The comment header is the second packet and may span many pages when it holds artwork.
  const parts = [];
  let p = 0;
  let packet = 0;
  let total = 0;
  while (p < file.size && total < MAX_TAG) {
    const h = await bytes(file, p, 27 + 255);
    if (ascii(h, 0, 4) !== 'OggS') return;
    const segs = h[26];
    const table = h.subarray(27, 27 + segs);
    let o = p + 27 + segs;
    const body = await bytes(file, o, table.reduce((a, c) => a + c, 0));
    let at = 0;
    for (const s of table) {
      if (packet === 1) { parts.push(body.subarray(at, at + s)); total += s; }
      at += s;
      if (s < 255 && packet++ === 1) { finish(); return; }
    }
    p = o + body.length;
  }
  function finish() {
    const b = new Uint8Array(total);
    let n = 0;
    for (const x of parts) { b.set(x, n); n += x.length; }
    if (ascii(b, 0, 8) === 'OpusTags') vorbisComments(b.subarray(8), out);
    else if (ascii(b, 1, 6) === 'vorbis') vorbisComments(b.subarray(7), out);
    else if (b[0] === 0x84) vorbisComments(b.subarray(4), out); // Ogg FLAC
  }
}

/* ---------- MP4 ---------- */
async function parseMp4(file, out) {
  let p = 0;
  for (let i = 0; i < 4096 && p + 8 <= file.size; i++) {
    const h = await bytes(file, p, 16);
    let size = u32(h, 0);
    if (size === 1) size = u32(h, 8) * 2 ** 32 + u32(h, 12);
    if (size === 0) size = file.size - p;
    if (size < 8) return;
    if (ascii(h, 4, 4) === 'moov') {
      if (size <= MAX_TAG) mp4Tags(await bytes(file, p + 8, size - 8), out);
      return;
    }
    p += size;
  }
}

function* atoms(b) {
  let p = 0;
  while (p + 8 <= b.length) {
    const size = u32(b, p) || b.length - p;
    if (size < 8 || p + size > b.length) return;
    yield [String.fromCharCode(b[p + 4], b[p + 5], b[p + 6], b[p + 7]), b.subarray(p + 8, p + size)];
    p += size;
  }
}
const child = (b, name) => { if (b) for (const [n, d] of atoms(b)) if (n === name) return d; return undefined; };

const ITUNES = { '\xa9nam': 'title', '\xa9ART': 'artist', aART: 'albumArtist', '\xa9alb': 'album', '\xa9day': 'year', '\xa9gen': 'genre' };

function mp4Tags(moov, out) {
  const holder = child(child(moov, 'udta'), 'meta') ?? child(moov, 'meta');
  if (!holder) return;
  const ilst = child(holder.subarray(4), 'ilst') ?? child(holder, 'ilst');
  if (!ilst) return;
  for (const [name, body] of atoms(ilst)) {
    const data = child(body, 'data');
    if (!data) continue;
    const value = data.subarray(8);
    if (ITUNES[name]) out[ITUNES[name]] ||= utf8(value);
    else if (name === 'gnre') out.genre ||= GENRES[((value[0] << 8) | value[1]) - 1] ?? '';
    else if (name === 'trkn') out.trackNo = (value[2] << 8) | value[3];
    else if (name === 'disk') out.discNo = (value[2] << 8) | value[3];
    else if (name === 'covr') setPicture(out, value, 3);
  }
}

/* ---------- WAV / AIFF ---------- */
const RIFF = { INAM: 'title', IART: 'artist', IPRD: 'album', ICRD: 'year', IGNR: 'genre', ITRK: 'trackNo', IPRT: 'trackNo' };

async function parseChunks(file, out, little) {
  const read32 = little ? u32le : u32;
  let info = null;
  let p = 12;
  for (let i = 0; i < 512 && p + 8 <= file.size; i++) {
    const h = await bytes(file, p, 12);
    const id = ascii(h, 0, 4);
    const size = read32(h, 4);
    if (/^id3 $/i.test(id) && size < MAX_TAG) parseId3(await bytes(file, p + 8, size), out);
    else if (id === 'LIST' && ascii(h, 8, 4) === 'INFO' && size < 1 << 20) info = await bytes(file, p + 12, size - 4);
    p += 8 + size + (size & 1);
  }
  for (let q = 0; info && q + 8 <= info.length;) {
    const id = ascii(info, q, 4);
    const size = u32le(info, q + 4);
    const raw = info.subarray(q + 8, q + 8 + size);
    const end = raw.indexOf(0);
    const v = legacy(end < 0 ? raw : raw.subarray(0, end));
    const key = RIFF[id];
    if (key) out[key] ||= key === 'trackNo' ? firstNumber(v) : v;
    q += 8 + size + (size & 1);
  }
}

const GENRES = ('Blues,Classic Rock,Country,Dance,Disco,Funk,Grunge,Hip-Hop,Jazz,Metal,New Age,Oldies,Other,Pop,R&B,Rap,Reggae,Rock,Techno,'
  + 'Industrial,Alternative,Ska,Death Metal,Pranks,Soundtrack,Euro-Techno,Ambient,Trip-Hop,Vocal,Jazz+Funk,Fusion,Trance,Classical,'
  + 'Instrumental,Acid,House,Game,Sound Clip,Gospel,Noise,Alternative Rock,Bass,Soul,Punk,Space,Meditative,Instrumental Pop,'
  + 'Instrumental Rock,Ethnic,Gothic,Darkwave,Techno-Industrial,Electronic,Pop-Folk,Eurodance,Dream,Southern Rock,Comedy,Cult,Gangsta,'
  + 'Top 40,Christian Rap,Pop/Funk,Jungle,Native US,Cabaret,New Wave,Psychedelic,Rave,Showtunes,Trailer,Lo-Fi,Tribal,Acid Punk,Acid Jazz,'
  + 'Polka,Retro,Musical,Rock & Roll,Hard Rock').split(',');
