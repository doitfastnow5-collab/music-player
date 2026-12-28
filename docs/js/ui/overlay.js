import { h, icon } from './dom.js';
import { reportError } from '../core/events.js';

const region = () => document.getElementById('toasts');

/** An open dialog blocks everything outside it, so messages move into the topmost one. */
function placeToasts() {
  const box = region();
  const home = [...document.querySelectorAll('dialog[open]')].at(-1) ?? document.body;
  if (box.parentNode !== home) home.append(box);
  if (!box.childElementCount) return;
  try { box.hidePopover?.(); box.showPopover?.(); } catch { /* older iOS: normal fixed layer */ }
}

/** Short message at the bottom. Shown as a popover so it also appears above open sheets. */
export function toast(text, { error = false, action, sticky = false } = {}) {
  const box = region();
  const el = h('div', { class: error ? 'toast error' : 'toast' }, h('span', {}, text));
  const close = () => {
    el.remove();
    if (!box.childElementCount) box.hidePopover?.();
  };
  if (sticky) el.append(h('button', { type: 'button', onclick: () => close() }, 'Later'));
  if (action) el.append(h('button', { type: 'button', onclick: () => { close(); action.run(); } }, action.label));
  while (box.childElementCount >= 2) box.firstElementChild.remove();
  box.append(el);
  placeToasts();
  if (!sticky) setTimeout(close, error ? 6000 : 3000);
  return close;
}

/** Runs an action and shows a clear message if it fails. */
export async function attempt(fn, failText = 'That did not work.') {
  try { return await fn(); } catch (err) {
    reportError(err, 'action');
    toast(err?.name === 'QuotaExceededError' ? 'There is not enough free storage on this iPhone.' : `${failText} ${err?.message ?? ''}`.trim(), { error: true });
    return undefined;
  }
}

/** Opens a modal dialog and resolves with the value it was closed with. */
export function openDialog(content, { className = 'sheet', label, dismissable = true } = {}) {
  let result;
  const dialog = h('dialog', { class: className, 'aria-label': label });
  const close = (value) => { result = value; dialog.close(); };
  dialog.append(...[].concat(typeof content === 'function' ? content(close) : content));
  if (dismissable) {
    dialog.addEventListener('click', (e) => {
      const r = dialog.getBoundingClientRect();
      const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
      if (e.target === dialog && !inside) close();
    });
  } else dialog.addEventListener('cancel', (e) => e.preventDefault());
  const closed = new Promise((resolve) => {
    dialog.addEventListener('close', () => { placeToasts(); dialog.remove(); resolve(result); }, { once: true });
  });
  document.body.append(dialog);
  dialog.showModal();
  placeToasts();
  return { dialog, close, closed };
}

/** Action sheet. Items: { label, icon, run, danger, checked }. */
export function actionSheet(title, items) {
  const { closed } = openDialog((close) => [
    h('div', { class: 'sheet-title', dir: 'auto' }, title),
    h('div', { class: 'sheet-items' }, items.filter(Boolean).map((it) =>
      h('button', { type: 'button', class: it.danger ? 'sheet-item danger' : 'sheet-item', onclick: () => close(it) },
        it.icon ? icon(it.icon) : null, h('span', { dir: 'auto' }, it.label), it.checked ? h('span', { class: 'end' }, icon('check')) : null))),
    h('button', { type: 'button', class: 'sheet-cancel', onclick: () => close() }, 'Cancel'),
  ], { label: title });
  return closed.then((it) => it?.run?.());
}

export function confirmSheet(title, text, okLabel, { danger = false } = {}) {
  return openDialog((close) => [
    h('h2', { dir: 'auto' }, title), h('p', {}, text),
    h('div', { class: 'row-buttons' },
      h('button', { type: 'button', class: 'btn', onclick: () => close(false) }, 'Cancel'),
      h('button', { type: 'button', class: danger ? 'btn danger' : 'btn primary', onclick: () => close(true) }, okLabel)),
  ], { className: 'sheet form', label: title }).closed.then(Boolean);
}

export function promptSheet(title, { value = '', label = 'Name', ok = 'Save' } = {}) {
  let input;
  const { closed } = openDialog((close) => {
    input = h('input', { type: 'text', value, maxlength: 100, dir: 'auto', 'aria-label': label, enterkeyhint: 'done', autocomplete: 'off' });
    const submit = (e) => {
      e.preventDefault();
      const v = input.value.trim();
      if (v) close(v); else input.focus();
    };
    return h('form', { onsubmit: submit }, h('h2', {}, title), input,
      h('div', { class: 'row-buttons' },
        h('button', { type: 'button', class: 'btn', onclick: () => close() }, 'Cancel'),
        h('button', { type: 'submit', class: 'btn primary' }, ok)));
  }, { className: 'sheet form', label: title });
  input.focus();
  input.select();
  return closed.then((v) => v ?? null);
}
