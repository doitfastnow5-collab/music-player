import { normalize, shuffled } from '../core/util.js';

/**
 * Free music on the internet, from two open sources:
 * - Audius: artists publish songs for free listening through its public interface. Played online, never saved.
 * - Internet Archive: concerts from the Live Music Archive (bands that allow trading) and Creative Commons
 *   net labels. These may be downloaded, so a song added to the library is also saved on the phone.
 * Only the source and the song's own key are stored; addresses are always built here.
 */
const AUDIUS = 'https://api.audius.co/v1';
const ARCHIVE = 'https://archive.org';
const SOUNDBOARD = /soundboard|\bsbd\b|matrix|multi-?track/i; // recorded from the mixing desk: much clearer than from the audience
const APP = 'app_name=private-player';
const LONGEST = 25 * 60; // longer uploads are mixes and podcasts, not songs

async function json(url, signal) {
  const res = await fetch(url, { signal, credentials: 'omit' });
  if (!res.ok) throw new Error(`The music service answered with an error (${res.status}).`);
  return res.json();
}

const song = (src, key, fields) => ({
  id: `${src}:${key}`, fp: `${src}:${key}`, remote: { src, key }, title: '', artist: '', album: '', albumArtist: '', trackNo: 0, discNo: 0,
  year: '', genre: '', duration: 0, size: 0, mime: 'audio/mpeg', fileName: '', addedAt: 0, favorite: 0, lastPlayedAt: 0, playCount: 0, artId: null, ...fields,
});
const text = (v) => (Array.isArray(v) ? v.join(', ') : typeof v === 'string' || typeof v === 'number' ? String(v) : '').trim();

/** Anyone can upload to Audius, also copies of other people's songs. Only verified artists and open licences are shown. */
const isCleared = (t) => t.user?.is_verified === true || /\bCC\b|creative commons|public domain/i.test(t.license ?? '');

const playable = (t) => t.is_streamable && !t.is_stream_gated && !t.is_delete && !t.is_unlisted && t.access?.stream !== false
  && t.duration >= 45 && t.duration < LONGEST && isCleared(t);
const fromAudius = (t) => song('audius', t.id, {
  title: text(t.title), artist: text(t.user?.name), genre: text(t.genre), duration: t.duration || 0,
  year: text(t.release_date).slice(0, 4), artId: t.artwork?.['480x480'] ?? null,
});

export async function searchSongs(query, signal) {
  const { data } = await json(`${AUDIUS}/tracks/search?query=${encodeURIComponent(query)}&limit=100&${APP}`, signal);
  return (data ?? []).filter(playable).slice(0, 40).map(fromAudius);
}

/** Songs from free live recordings, found by song name or by artist. Every result is one playable song. */
export async function searchLive(query, signal) {
  const words = query.replace(/[^\p{L}\p{N}\p{M}' ]+/gu, ' ').split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const each = words.map((w) => `(title:"${w}" OR creator:"${w}")`).join(' AND ');
  const q = `(collection:etree OR (collection:netlabels AND licenseurl:*)) AND NOT collection:stream_only AND NOT mediatype:collection AND ((${each}) OR description:"${words.join(' ')}")`;
  const found = await findShows(q, 18, signal);
  const best = [...found.filter((d) => SOUNDBOARD.test(d.source)), ...found.filter((d) => !SOUNDBOARD.test(d.source))].slice(0, 7);
  const shows = await Promise.allSettled(best.map((d) => openShow(d.id, signal)));
  if (shows.length && shows.every((r) => r.status === 'rejected')) throw shows[0].reason;
  const want = normalize(query).split(' ').filter(Boolean);
  const has = (text) => { const key = normalize(text); return want.every((w) => key.includes(w)); };
  const all = shows.flatMap((r) => (r.status === 'fulfilled' ? r.value.tracks : [])).filter((t) => has(`${t.title} ${t.artist}`));
  return once([...all.filter((t) => has(t.title)), ...all.filter((t) => !has(t.title))]).slice(0, 40);
}

/** Recordings that match, the most popular first. */
async function findShows(q, rows, signal) {
  const fields = ['identifier', 'creator', 'source'].map((f) => `&fl%5B%5D=${f}`).join('');
  const { response } = await json(`${ARCHIVE}/advancedsearch.php?q=${encodeURIComponent(q)}${fields}&sort%5B%5D=${encodeURIComponent('downloads desc')}&rows=${rows}&output=json`, signal);
  return (response?.docs ?? []).map((d) => ({ id: d.identifier, artist: text(d.creator), source: `${text(d.source)} ${d.identifier}` }));
}

/** Clear live recordings of some of these bands, one song of each band in turn. */
export async function liveBy(bands, signal) {
  if (!bands.length) return [];
  // Several are asked at once and the first answers are used, so there is something to play soon.
  const songs = await firstOf(3, shuffled(bands).slice(0, 6).map(async (band) => {
    const shows = await findShows(`collection:etree AND NOT collection:stream_only AND NOT mediatype:collection AND creator:"${band}" AND source:(soundboard OR sbd OR matrix OR multitrack)`, 12, signal);
    if (!shows.length) return [];
    const { tracks } = await openShow(shuffled(shows)[0].id, signal);
    return shuffled(once(tracks).filter((t) => t.duration > 100 && t.duration < 540 && !/\b(jam|drums|space|medley|interview|solo|disc)\b/i.test(t.title))).slice(0, 3);
  }));
  return [0, 1, 2].flatMap((i) => songs.map((s) => s[i])).filter(Boolean);
}

/** The first `count` answers that hold songs, or fewer when there are no more. */
const firstOf = (count, asked) => new Promise((resolve, reject) => {
  const got = [];
  let left = asked.length;
  let failed = 0;
  const done = (songs) => {
    if (songs?.length) got.push(songs);
    if (--left && got.length < count) return;
    if (failed === asked.length) reject(new Error('The music service did not answer.')); else resolve([...got]);
  };
  for (const p of asked) p.then(done, () => { failed++; done(); });
});

/** Popular songs of these genres, in changing order. */
export async function songsOf(genres, signal) {
  const lists = await Promise.allSettled(genres.flatMap((g) => ['month', 'allTime'].map((time) => json(`${AUDIUS}/tracks/trending?genre=${encodeURIComponent(g)}&time=${time}&limit=100&${APP}`, signal))));
  if (lists.every((r) => r.status === 'rejected')) throw lists[0].reason;
  const all = lists.flatMap((r) => (r.status === 'fulfilled' ? r.value.data ?? [] : [])).filter((t) => playable(t) && t.duration < 480);
  return shuffled([...new Map(all.map((t) => [t.id, t])).values()]).slice(0, 15).map(fromAudius);
}

const FILE_NAME = /\d{4}[-._]\d\d[-._]\d\d|\bd\d+[-_. ]?t(rack)?\d+|\d[ds]\d*t\d+|\b(set|track) ?\d+/i; // the song has no real title
/** Leaves out tuning and applause, and keeps one version of every song. */
function once(tracks) {
  const seen = new Set();
  return tracks.filter((t) => {
    const key = normalize(`${t.title}|${t.artist}`);
    if (t.duration < 45 || seen.has(key) || /^(intro|outro|crowd|tuning|banter|applause|encore|talk|stage|band intro|\W*$)/i.test(t.title) || FILE_NAME.test(t.title)) return false;
    seen.add(key);
    return true;
  });
}

const START = ['johnmayer2008-08-02.DPA4023.flac16', 'jjohnson2004-08-28.at831.baracus.shnf'];
/** Something to play before anything was typed. */
export async function startLive(signal) {
  const shows = await Promise.allSettled(START.map((id) => openShow(id, signal)));
  if (shows.every((r) => r.status === 'rejected')) throw shows[0].reason;
  return shows.flatMap((r) => (r.status === 'fulfilled' ? once(r.value.tracks).slice(0, 10) : []));
}
export async function popularSongs(signal) {
  const { data } = await json(`${AUDIUS}/tracks/trending?time=week&limit=100&${APP}`, signal);
  return (data ?? []).filter((t) => playable(t) && t.duration < 480).slice(0, 25).map(fromAudius);
}

const artOf = (item) => `${ARCHIVE}/services/img/${encodeURIComponent(item)}`;

/** The songs of one concert or album. */
export async function openShow(item, signal) {
  const { metadata: m, files } = await json(`${ARCHIVE}/metadata/${encodeURIComponent(item)}`, signal);
  if (!m) throw new Error('This recording is no longer available.');
  if ([].concat(m.collection ?? []).includes('stream_only')) throw new Error('The band allows this recording on its own site only.');
  const mp3 = (files ?? []).filter((f) => /\.mp3$/i.test(f.name) && !f.private && !/64Kbps/i.test(f.format ?? ''));
  const best = mp3.filter((f) => /VBR MP3/i.test(f.format ?? ''));
  const use = best.length ? best : mp3.filter((f) => f.source === 'original').length ? mp3.filter((f) => f.source === 'original') : mp3;
  const artist = text(m.creator);
  const title = text(m.title);
  const tracks = use.map((f, i) => song('archive', `${item}/${f.name}`, {
    title: cleanTitle(text(f.title) || f.name.replace(/^.*\//, '').replace(/\.mp3$/i, ''), parseInt(f.track, 10)), artist: text(f.creator || f.artist) || artist, album: title, albumArtist: artist,
    trackNo: parseInt(f.track, 10) || i + 1, duration: seconds(f.length), year: text(m.year || m.date).slice(0, 4), genre: styleWords(m.subject), artId: artOf(item),
  })).sort((a, b) => a.trackNo - b.trackNo);
  return { title, artist, tracks, art: artOf(item) };
}

/** Removes what tapers write around a title: "16 Song >", "E: Song #". */
const cleanTitle = (title, no) => title.replace(/^(\d{1,2})[\s.)-]+(?=\S)/, (all, n) => (Number(n) === no || n[0] === '0' ? '' : all))
  .replace(/^(E\d?|encore)\s*[:.]\s*/i, '').replace(/[\s>*#^%$@~+,"-]+$/, '') || title;

/** Only the part of the free-form tags that names a style. */
const styleWords = (subject) => [...new Set(text(subject).match(/bluegrass|country|americana|reggae|funk|soul|blues|hip.?hop|electronic|jazz|acoustic|folk|indie|punk|metal|rock/gi) ?? [])].slice(0, 2).join(', ');

/** "3:45" or "225.1" */
const seconds = (v) => String(v ?? '').split(':').reduce((sum, part) => sum * 60 + (parseFloat(part) || 0), 0);

export const canSave = (remote) => remote?.src === 'archive';

export function streamURL({ src, key }) {
  if (src === 'audius') return `${AUDIUS}/tracks/${encodeURIComponent(key)}/stream?${APP}`;
  if (src === 'archive') return `${ARCHIVE}/download/${key.split('/').map(encodeURIComponent).join('/')}`;
  throw new Error('Unknown music source.');
}

/** Gets the whole song, so skipping and the lock screen work as with songs on the phone. */
export async function fetchSong(track) {
  const url = streamURL(track.remote);
  let res;
  try { res = await fetch(url, { credentials: 'omit' }); } catch (err) {
    if (navigator.onLine === false) throw new Error('This song needs an internet connection.');
    return url; // the server allows playing but not reading: let the audio element load it
  }
  if (!res.ok) throw new Error(`The music service answered with an error (${res.status}).`);
  const data = await res.blob();
  if (!data.size) throw new Error('The music service sent an empty file.');
  return new Blob([data], { type: track.mime });
}
