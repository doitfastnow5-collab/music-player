// Lists every app file with its hash and writes docs/sw.js. Run after any change: npm run build
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = new URL('../docs/', import.meta.url).pathname;
const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
const sha = (b) => createHash('sha256').update(b).digest('hex');
const files = Object.fromEntries(walk(root).map((f) => relative(root, f)).filter((f) => f !== 'sw.js' && !f.startsWith('.')).sort()
  .map((f) => [f, sha(readFileSync(join(root, f)))]));
const template = readFileSync(new URL('./sw.template.js', import.meta.url), 'utf8');
const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const id = `${version}-${sha(JSON.stringify(files) + template).slice(0, 7)}`;
writeFileSync(join(root, 'sw.js'), template.replace('__VERSION__', id).replace('__FILES__', JSON.stringify(files, null, 2)));
console.log(`sw.js ${id}, ${Object.keys(files).length} files`);
