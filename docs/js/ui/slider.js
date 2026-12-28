import { h } from './dom.js';
import { clamp, formatTime } from '../core/util.js';

/** Progress bar: tap anywhere or drag. The song only jumps when the finger is lifted. */
export function progressBar({ onSeek, onPreview }) {
  const fill = h('div', { class: 'bar-fill' });
  const knob = h('div', { class: 'bar-knob' });
  const el = h('div', { class: 'bar', role: 'slider', tabindex: '0', 'aria-label': 'Position in song', 'aria-valuemin': '0' },
    h('div', { class: 'bar-track' }, fill), knob);
  let duration = 0;
  let value = 0;
  let pointer = null;

  const paint = (v) => {
    const f = duration ? clamp(v / duration, 0, 1) : 0;
    fill.style.transform = `scaleX(${f})`;
    knob.style.left = `${f * 100}%`;
    el.setAttribute('aria-valuenow', String(Math.round(v)));
    el.setAttribute('aria-valuetext', `${formatTime(v)} of ${formatTime(duration)}`);
  };
  const at = (e) => {
    const r = el.getBoundingClientRect();
    return clamp((e.clientX - r.left) / r.width, 0, 1) * duration;
  };
  el.addEventListener('pointerdown', (e) => {
    if (!duration || pointer !== null || e.button > 0) return;
    pointer = e.pointerId;
    try { el.setPointerCapture(pointer); } catch { /* pointer already gone */ }
    el.classList.add('active');
    value = at(e); paint(value); onPreview(value);
  });
  el.addEventListener('pointermove', (e) => {
    if (e.pointerId !== pointer) return;
    value = at(e); paint(value); onPreview(value);
  });
  const end = (commit) => (e) => {
    if (e.pointerId !== pointer) return;
    const target = value; // clearing the preview repaints the bar and overwrites `value`
    pointer = null;
    el.classList.remove('active');
    if (commit) onSeek(target);
    onPreview(null);
  };
  el.addEventListener('pointerup', end(true));
  el.addEventListener('pointercancel', end(false));
  el.addEventListener('keydown', (e) => {
    const step = { ArrowRight: 5, ArrowUp: 5, ArrowLeft: -5, ArrowDown: -5, PageUp: 30, PageDown: -30 }[e.key];
    const target = e.key === 'Home' ? 0 : e.key === 'End' ? duration : step && value + step;
    if (target === undefined || !duration) return;
    e.preventDefault();
    onSeek(clamp(target, 0, duration));
  });
  return {
    el,
    /** Drops a drag in progress, used when another song starts under the finger. */
    cancel() {
      if (pointer === null) return;
      pointer = null;
      el.classList.remove('active');
      onPreview(null);
    },
    set(pos, dur) {
      duration = dur;
      el.setAttribute('aria-valuemax', String(Math.round(dur)));
      if (pointer === null) { value = pos; paint(pos); }
    },
  };
}
