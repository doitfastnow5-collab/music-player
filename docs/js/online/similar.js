import { normalize, shuffled } from '../core/util.js';
import { liveBy, songsOf } from './catalog.js';

/**
 * Finds songs in the style of another song. A style is known by its words (genre tags) and by bands
 * that play it; `live` bands allow free trading of their concerts, `genres` are names Audius uses.
 */
const STYLES = [
  { words: /bluegrass|country|americana|newgrass/, genres: ['Country', 'Folk'], live: ['Billy Strings', 'Yonder Mountain String Band', 'Railroad Earth', 'Greensky Bluegrass', 'Leftover Salmon', 'Steep Canyon Rangers', 'Hot Buttered Rum', 'Cornmeal', 'Infamous Stringdusters'] },
  { words: /reggae|\bska\b|dub\b|dancehall/, genres: ['Reggae', 'Dancehall'], live: ['John Brown\'s Body', 'Groundation', 'Slightly Stoopid', 'SOJA', 'Michael Franti'] },
  { words: /funk|soul|r&b|blues|motown|gospel/, genres: ['R&B/Soul', 'Funk', 'Blues'], live: ['Tedeschi Trucks Band', 'Derek Trucks Band', 'Robert Randolph', 'Soulive', 'Lettuce', 'Galactic', 'Rebirth Brass Band', 'California Honeydrops', 'JJ Grey', 'Animal Liberation Orchestra', 'North Mississippi Allstars', 'Karl Denson'] },
  { words: /hip.?hop|\brap\b|trap/, genres: ['Hip-Hop/Rap', 'Trap'], live: [] },
  { words: /electro|house|techno|trance|dubstep|drum & bass|future bass|edm|dance|disco|downtempo|jungle|glitch|hardstyle/, genres: ['Electronic', 'House', 'Future Bass'], live: [] },
  { words: /jazz|swing/, genres: ['Jazz'], live: ['Medeski Martin', 'Charlie Hunter', 'Garaj Mahal', 'Soulive'] },
  { words: /lo-?fi|ambient|chill/, genres: ['Lo-Fi', 'Ambient'], live: [] },
  { words: /acoustic|folk|singer|songwriter/, genres: ['Acoustic', 'Folk'], live: ['Jack Johnson', 'John Mayer', 'Elliott Smith', 'Jason Mraz', 'Donavon Frankenreiter', 'Mason Jennings', 'Glen Phillips', 'Matt Nathanson', 'Howie Day', 'Andrew Bird', 'Cowboy Junkies', 'Danny Schmidt', 'G. Love'] },
  { words: /rock|alternative|indie|grunge|punk|metal|jam/, genres: ['Rock', 'Alternative'], live: ['Smashing Pumpkins', 'Warren Zevon', 'Drive-By Truckers', 'My Morning Jacket', 'Ryan Adams', 'Cracker', 'Blues Traveler', 'Gov\'t Mule', 'Big Head Todd', 'Guster', 'Little Feat', 'The Samples', 'Ween', 'Fugazi', 'Rusted Root', 'Camper Van Beethoven', 'Mother Hips', 'moe.', 'String Cheese Incident', 'Umphrey\'s McGee', 'Ekoostik Hookah', 'Goose', 'Joe Russo\'s Almost Dead'] },
  { words: /\bpop\b|latin|world/, genres: ['Pop'], live: ['Jason Mraz', 'John Mayer', 'Guster', 'Matt Nathanson'] },
];
const ROCK = STYLES.find((s) => s.words.test('rock'));

export function styleOf(t) {
  const artist = normalize(t.artist);
  const tags = normalize(t.genre);
  return (artist && STYLES.find((s) => s.live.some((name) => artist.includes(normalize(name)))))
    || (tags && STYLES.find((s) => s.words.test(tags))) || (t.remote?.src === 'archive' ? ROCK : null);
}

const hebrew = (t) => /[\u05d0-\u05ea]/.test(`${t.title}${t.artist}`);
const nameOf = (t) => normalize(`${t.title}|${t.artist}`);

/** Songs from the user's own library that go with this one, the closest first. */
export function similarOwn(track, tracks) {
  const style = styleOf(track);
  const score = (t) => (t.artist && normalize(t.artist) === normalize(track.artist) ? 3 : 0)
    + (style && styleOf(t) === style ? 2 : 0) + (hebrew(t) && hebrew(track) ? 1 : 0);
  return shuffled(tracks).map((t) => [score(t), t]).filter(([s]) => s > 0).sort((a, b) => b[0] - a[0]).map(([, t]) => t);
}

/** Free online songs in the same style. A live song is followed by live songs, other songs by their genre. */
export async function similarOnline(track, signal) {
  const style = styleOf(track) ?? ROCK;
  const genres = track.remote?.src === 'audius' && track.genre ? [track.genre] : style.genres;
  const ways = [() => liveBy(style.live, signal), () => songsOf(genres, signal)];
  if (track.remote?.src === 'audius' || !style.live.length) ways.reverse();
  let failure = null;
  for (const way of ways) {
    try { const found = await way(); if (found.length) return found; } catch (err) { failure = err; }
  }
  if (failure) throw failure;
  return [];
}

/** Mixes both, without songs that are already waiting or were just heard. */
export function mix(own, online, heard) {
  const seen = new Set(heard.map(nameOf));
  const fresh = (list) => list.filter((t) => !seen.has(nameOf(t)) && seen.add(nameOf(t)));
  const a = fresh(own); const b = fresh(online);
  const out = [];
  while (out.length < 12 && (a.length || b.length)) { if (b.length) out.push(b.shift()); if (a.length) out.push(a.shift()); }
  return out;
}
