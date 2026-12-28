import { h } from './dom.js';
import { openDialog, toast } from './overlay.js';
import { importer } from '../app.js';
import { ACCEPT } from '../import/importer.js';
import { plural } from '../core/util.js';

/** Opens the iOS file picker and shows progress and results. */
export function pickAndImport() {
  if (importer.busy) { toast('An import is already running.'); return; }
  const input = h('input', { type: 'file', multiple: true, accept: ACCEPT, class: 'offscreen', 'data-import': true });
  // iOS needs the input to be part of the page while its picker is open.
  document.querySelectorAll('input[data-import]').forEach((el) => el.remove());
  document.body.append(input);
  input.addEventListener('cancel', () => input.remove());
  input.addEventListener('change', () => {
    const files = [...input.files];
    if (files.length) importFiles(files).finally(() => input.remove()); else input.remove();
  });
  input.click();
}

export async function importFiles(files) {
  const bar = h('progress', { max: files.length, value: 0, 'aria-label': 'Import progress' });
  const status = h('p', { class: 'status' }, 'Starting');
  const name = h('p', { class: 'sub ellipsis', dir: 'auto' }, '');
  const body = h('div', {}, h('h2', {}, 'Importing music'), bar, status, name,
    h('p', { class: 'sub' }, 'Keep the app open until this is finished.'));
  const foot = h('div', { class: 'row-buttons' }, h('button', { type: 'button', class: 'btn', onclick: (e) => {
    importer.cancel();
    e.target.disabled = true;
    e.target.textContent = 'Stopping';
  } }, 'Stop'));
  const { close, closed } = openDialog([body, foot], { className: 'sheet form', label: 'Importing music', dismissable: false });
  const off = importer.on('progress', (p) => {
    bar.max = p.total;
    bar.value = p.done;
    status.textContent = `${p.done} of ${p.total}`;
    name.textContent = p.current ?? '';
  });
  let r;
  try { r = await importer.run(files); } finally { off(); }

  const left = r.total - r.done;
  const lines = [
    r.added.length ? `${plural(r.added.length, 'song')} added.` : 'No songs were added.',
    r.duplicates.length ? `${plural(r.duplicates.length, 'song')} already in your library.` : null,
    r.full ? 'The storage is full, so the import stopped.' : null,
    left ? `${plural(left, 'file')} not imported.` : null,
  ];
  body.replaceChildren(h('h2', {}, r.failed.length || left ? 'Import finished with problems' : 'Import finished'),
    ...lines.filter(Boolean).map((l) => h('p', {}, l)),
    ...(r.failed.length ? [h('ul', { class: 'failures' }, r.failed.map((f) => h('li', {}, h('strong', { dir: 'auto' }, f.name), h('span', {}, f.reason))))] : []));
  foot.replaceChildren(h('button', { type: 'button', class: 'btn primary', onclick: () => close() }, 'Done'));
  await closed;
  return r;
}
