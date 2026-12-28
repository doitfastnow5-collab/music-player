import { h } from './dom.js';
import { attempt, openDialog } from './overlay.js';
import { library } from '../app.js';
import { makeArtwork } from '../import/artwork.js';

/** Lets the user correct details that a file's own tags got wrong, including the artwork. */
export function editTrack(id) {
  const t = library.get(id);
  if (!t) return undefined;
  const field = (key, label, props = {}) => h('label', { class: 'field' }, h('span', {}, label),
    h('input', { name: key, type: 'text', dir: 'auto', autocomplete: 'off', maxlength: 300, value: t[key] || '', ...props }));
  const picture = h('input', { name: 'picture', type: 'file', accept: 'image/*' });
  const removeArt = h('input', { type: 'checkbox' });
  return openDialog((close) => {
    const save = async (e) => {
      e.preventDefault();
      const data = new FormData(form);
      const get = (k) => String(data.get(k) ?? '').trim();
      const ok = await attempt(async () => {
        const patch = {
          title: get('title') || t.title, artist: get('artist'), album: get('album'), albumArtist: get('albumArtist'),
          year: get('year'), trackNo: parseInt(get('trackNo'), 10) || 0,
        };
        let art = null;
        if (picture.files[0]) {
          art = await makeArtwork(picture.files[0], (a) => library.all().some((x) => x.artId === a));
          patch.artId = art.id;
        } else if (removeArt.checked) patch.artId = null;
        await library.update(id, patch, art?.record);
        return true;
      }, 'The details could not be saved.');
      if (ok) close();
    };
    const form = h('form', { onsubmit: save }, h('h2', {}, 'Edit details'),
      field('title', 'Title'), field('artist', 'Artist'), field('album', 'Album'), field('albumArtist', 'Album artist'),
      h('div', { class: 'two' }, field('year', 'Year', { inputmode: 'numeric', maxlength: 4 }), field('trackNo', 'Track number', { inputmode: 'numeric', maxlength: 3 })),
      h('label', { class: 'field' }, h('span', {}, 'New artwork from Photos'), picture),
      t.artId ? h('label', { class: 'check' }, removeArt, 'Remove artwork') : null,
      h('div', { class: 'row-buttons' },
        h('button', { type: 'button', class: 'btn', onclick: () => close() }, 'Cancel'),
        h('button', { type: 'submit', class: 'btn primary' }, 'Save')));
    return form;
  }, { className: 'sheet form', label: 'Edit details', dismissable: false }).closed;
}
