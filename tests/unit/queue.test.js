import test from 'node:test';
import assert from 'node:assert/strict';
import { Queue } from '../../docs/js/player/queue.js';
const ids = (q) => q.items.map((e) => e.trackId).join('');
const make = (s, start = 0) => { const q = new Queue(); q.set([...s], start); return q; };

test('manual next and previous wrap forever', () => {
  const q = make('abc');
  let seen = '';
  for (let i = 0; i < 7; i++) { seen += q.currentId; q.goto(q.nextIndex()); }
  assert.equal(seen, 'abcabca');
  q.index = 0; q.goto(q.prevIndex()); assert.equal(q.currentId, 'c');
});
test('automatic advance respects repeat', () => {
  const q = make('ab', 1);
  assert.equal(q.autoIndex(), -1);
  q.repeat = 'all'; assert.equal(q.autoIndex(), 0);
  q.repeat = 'one'; assert.equal(q.autoIndex(), 1);
});
test('shuffle keeps the current song first, keeps every song, and is undone exactly', () => {
  const q = make('abcdefgh', 3);
  q.setShuffle(true);
  assert.equal(q.currentId, 'd'); assert.equal(q.index, 0);
  assert.deepEqual([...ids(q)].sort().join(''), 'abcdefgh');
  q.goto(4); const cur = q.currentId;
  q.setShuffle(false);
  assert.equal(ids(q), 'abcdefgh'); assert.equal(q.currentId, cur);
});
test('play next and append survive turning shuffle off', () => {
  const q = make('abcd', 1); q.setShuffle(true);
  q.playNext(['x']); assert.equal(q.idAt(1), 'x'); q.append(['y']);
  q.setShuffle(false); assert.equal(ids(q), 'abxcdy');
});
test('move keeps the current song', () => {
  const q = make('abcd', 1); q.move(3, 0); assert.equal(ids(q), 'dabc'); assert.equal(q.currentId, 'b');
  q.move(2, 3); assert.equal(q.currentId, 'b'); assert.equal(q.index, 3);
});
test('removing', () => {
  let q = make('abcd', 1);
  assert.equal(q.removeAt(0), false); assert.equal(q.currentId, 'b');
  assert.equal(q.removeAt(0), true); assert.equal(q.currentId, 'c');
  q = make('abc', 2); assert.equal(q.removeAt(2), true); assert.equal(q.currentId, 'a');
  q = make('aab', 0); assert.equal(q.removeTracks(['a']), true); assert.equal(ids(q), 'b');
  q.removeTracks(['b']); assert.equal(q.index, -1); assert.equal(q.nextIndex(), -1);
  q = make('abcd', 1); q.clearUpcoming(); assert.equal(ids(q), 'ab');
});
test('save and restore, also with missing songs and damaged data', () => {
  const q = make('abcde', 2); q.setShuffle(true); q.repeat = 'all'; q.goto(2);
  const cur = q.currentId; const data = JSON.parse(JSON.stringify(q.serialize()));
  const r = new Queue(); r.restore(data, () => true);
  assert.equal(ids(r), ids(q)); assert.equal(r.currentId, cur); assert.equal(r.repeat, 'all');
  r.setShuffle(false); assert.equal(ids(r), 'abcde');
  const m = new Queue(); m.restore(data, (id) => id !== cur); assert.equal(m.length, 4); assert.ok(m.current);
  for (const bad of [null, {}, { ids: 'x' }, { ids: ['a'], index: 99, original: [5], shuffle: true, repeat: 'zzz' }]) {
    const z = new Queue(); z.restore(bad); assert.ok(z.index < Math.max(1, z.length));
  }
});
test('random operations never lose the current song', () => {
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let run = 0; run < 300; run++) {
    const q = new Queue(rnd); q.set([...'abcdefghij'], Math.floor(rnd() * 10));
    for (let i = 0; i < 40; i++) {
      const cur = q.current; const n = q.length; const a = Math.floor(rnd() * n); const b = Math.floor(rnd() * n);
      const op = Math.floor(rnd() * 6); let lost = false;
      if (op === 0) q.move(a, b); else if (op === 1) q.setShuffle(!q.shuffle); else if (op === 2) q.playNext(['n']);
      else if (op === 3) q.append(['p']); else if (op === 4 && n) lost = q.removeAt(a); else if (op === 5) q.setShuffle(q.shuffle);
      if (!lost && cur) assert.equal(q.current, cur);
      if (q.length) assert.ok(q.index >= 0 && q.index < q.length); else assert.equal(q.index, -1);
      if (q.original) assert.deepEqual(new Set(q.original), new Set(q.items));
    }
  }
});
test('similar songs: no wrapping, and the mode is remembered', () => {
  const q = make('abc', 2); q.radio = true;
  assert.equal(q.nextIndex(), -1); assert.equal(q.upcoming, 0); q.index = 0; assert.equal(q.prevIndex(), 0);
  const r = new Queue(); r.restore(q.serialize()); assert.equal(r.radio, true);
});
