// Serves docs/ under /player/ exactly like GitHub Pages does (sub-path, no special headers).
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
export function serve(port, root) {
  const state = { root, requests: [] };
  const server = createServer(async (req, res) => {
    const path = new URL(req.url, 'http://x').pathname;
    state.requests.push(path);
    if (!path.startsWith('/player/')) { res.writeHead(404).end(); return; }
    const rel = normalize(path.slice(8) || 'index.html');
    try {
      const body = await readFile(join(state.root, rel));
      res.writeHead(200, { 'Content-Type': TYPES[extname(rel)] ?? 'application/octet-stream', 'Cache-Control': 'max-age=600' }).end(body);
    } catch { res.writeHead(404).end('not found'); }
  });
  return new Promise((ok) => server.listen(port, '127.0.0.1', () => ok({ state, close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }) })));
}
if (process.argv[1] === new URL(import.meta.url).pathname) { await serve(Number(process.argv[2] ?? 8123), new URL('../../docs/', import.meta.url).pathname); console.log('up'); }
