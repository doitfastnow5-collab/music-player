# Player

A private, offline music player for one iPhone. Plain JavaScript: no framework, no build step for the app code, no analytics. The search also asks two open music sources (Audius and the Internet Archive); everything else stays on the phone.

This repository holds only the app's code. **Music is never uploaded**: songs, artwork, playlists and history are stored by the iPhone inside the installed app.

- `docs/` the app, served as it is by GitHub Pages
  - `js/player/` queue, audio engine, lock screen controls
  - `js/import/` file import, ZIP, tags, artwork
  - `js/online/` free music on the internet: search, addresses, list of albums that artists give away
  - `js/data/` IndexedDB storage and the library
  - `js/ui/` screens
  - `sw.js` generated offline worker (template in `tools/`)
- `tests/unit/` queue and tag reading, `tests/e2e/` whole app in a browser with generated tones

After any change in `docs/`: `npm run build` (updates the version and file hashes), then `npm test`.
