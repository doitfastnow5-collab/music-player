// Stands in for the two open music sources, so the tests never use the internet.
import { readFileSync } from 'node:fs';
const FX = '/tmp/fx/';
const cors = { 'Access-Control-Allow-Origin': '*' };
export async function mockMusic(ctx) {
  const mp3 = (n) => ({ status: 200, headers: { ...cors, 'Content-Type': 'audio/mpeg' }, body: readFileSync(FX + n) });
  const song = (i) => ({ id: `s${i}`, title: `Sun Song ${i}`, duration: 60, license: 'Attribution CC BY', is_streamable: true, access: { stream: true }, user: { name: 'Sun Band' }, artwork: { '480x480': 'https://archive.org/services/img/x' } });
  await ctx.route(/^https:\/\/(?!localhost)/, (r) => {
    const u = r.request().url();
    if (/audius\.co\/v1\/tracks\/search/.test(u)) return r.fulfill({ headers: cors, json: { data: /sun/.test(u) ? [song(1), song(2), { ...song(3), is_stream_gated: true }, { ...song(4), license: 'All rights reserved' }] : [] } });
    if (/audius\.co\/v1\/tracks\/s(\d)\/stream/.test(u)) return r.fulfill(mp3(/s1/.test(u) ? 'Alpha.mp3' : 'Bravo.mp3'));
    if (/trending\?genre/.test(u)) return r.fulfill({ headers: cors, json: { data: [6, 7, 8].map((i) => ({ ...song(i), title: `Similar ${i}`, genre: 'Rock' })) } });
    if (/tracks\/trending/.test(u)) return r.fulfill({ headers: cors, json: { data: [{ ...song(5), title: 'Hit Song' }] } });
    if (/advancedsearch/.test(u)) return r.fulfill({ headers: cors, json: { response: { docs: /sun/.test(u) ? [{ identifier: 'sun1', title: 'Sun Live', creator: 'Sun Band' }] : [] } } });
    if (/metadata\//.test(u)) return r.fulfill({ headers: cors, json: { metadata: { title: 'Sun Live', creator: 'Sun Band', collection: ['etree'] }, files: [{ name: 'a 1.mp3', format: 'VBR MP3', title: 'Opening >', track: '1', length: '1:04' }, { name: 'b.mp3', format: 'VBR MP3', title: 'Closing', track: '2', length: '64.0' }, { name: 'c.mp3', format: 'VBR MP3', title: 'Tuning', track: '3', length: '90' }, { name: 'a.flac', format: 'Flac' }] } });
    if (/archive\.org\/download\//.test(u)) return r.fulfill(mp3(/a%201/.test(u) ? 'Charlie.mp3' : 'Delta.mp3'));
    if (/services\/img/.test(u)) return r.fulfill({ headers: { ...cors, 'Content-Type': 'image/jpeg' }, body: readFileSync(`${FX}red.jpg`) });
    if (/bandcamp/.test(u)) return r.fulfill({ contentType: 'text/html', body: '<p>player</p>' });
    return r.abort();
  });
}
