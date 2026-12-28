import { h } from './dom.js';
import { clamp } from '../core/util.js';

const keyOf = (item) => item.qid ?? item.id;
const sameOrder = (a, b) => a.length === b.length && a.every((x, i) => keyOf(x) === keyOf(b[i]));

/**
 * Scrolling list that only creates the visible rows, so thousands of songs stay smooth.
 * With `onMove`, rows can be reordered by dragging any element marked `data-drag`.
 */
export class VirtualList {
  #items = [];
  #rows = new Map(); // index -> element
  #frame = 0;
  #drag = null;
  #resize;

  constructor({ rowHeight = 64, render, header = null, empty = null, onMove = null }) {
    this.rowHeight = rowHeight;
    this.render = render;
    this.onMove = onMove;
    this.space = h('div', { class: 'vspace', role: 'list' });
    this.emptyBox = h('div', { class: 'vempty', hidden: true }, empty);
    this.header = h('div', { class: 'vheader' }, header);
    this.el = h('div', { class: 'vlist' }, this.header, this.emptyBox, this.space);
    this.el.addEventListener('scroll', () => this.#schedule(), { passive: true });
    if (onMove) this.space.addEventListener('pointerdown', (e) => this.#startDrag(e));
    this.#resize = new ResizeObserver(() => this.#schedule());
    this.#resize.observe(this.el);
    this.#resize.observe(this.header);
  }

  get items() { return this.#items; }

  setItems(items) {
    if (this.#drag && sameOrder(items, this.#items)) { this.#items = items; return; } // keep the row under the finger
    this.#cancelDrag();
    this.#items = items;
    this.space.style.height = `${items.length * this.rowHeight}px`;
    this.emptyBox.hidden = items.length > 0;
    this.#clear();
    this.#draw();
  }

  /** Draws the visible rows again, for example after the playing song changed. */
  refresh() { if (!this.#drag) { this.#clear(); this.#draw(); } }

  scrollToIndex(i) {
    this.el.scrollTop = Math.max(0, this.space.offsetTop + i * this.rowHeight - this.el.clientHeight / 3);
    this.#draw();
  }

  destroy() { this.#cancelDrag(); this.#resize.disconnect(); cancelAnimationFrame(this.#frame); }

  #clear() { for (const el of this.#rows.values()) el.remove(); this.#rows.clear(); }
  #schedule() { cancelAnimationFrame(this.#frame); this.#frame = requestAnimationFrame(() => this.#draw()); }

  #draw() {
    const view = this.el.clientHeight || innerHeight;
    const top = this.el.scrollTop - this.space.offsetTop;
    const first = clamp(Math.floor(top / this.rowHeight) - 5, 0, this.#items.length);
    const last = clamp(Math.ceil((top + view) / this.rowHeight) + 5, 0, this.#items.length);
    for (const [i, el] of this.#rows) {
      if ((i < first || i >= last) && i !== this.#drag?.from) { el.remove(); this.#rows.delete(i); }
    }
    for (let i = first; i < last; i++) {
      if (this.#rows.has(i)) continue;
      const el = this.render(this.#items[i], i);
      el.classList.add('vrow');
      el.setAttribute('role', 'listitem');
      el.style.height = `${this.rowHeight}px`;
      this.#rows.set(i, el);
      this.#place(el, i);
      this.space.append(el);
    }
  }

  #place(el, i) {
    let y = i * this.rowHeight;
    const d = this.#drag;
    if (d) {
      if (i === d.from) y = d.y;
      else if (i > d.from && i <= d.to) y -= this.rowHeight;
      else if (i < d.from && i >= d.to) y += this.rowHeight;
    }
    el.style.transform = `translateY(${y}px)`;
  }

  #startDrag(e) {
    const grip = e.target.closest('[data-drag]');
    if (!grip || this.#drag || e.button > 0) return;
    const row = grip.closest('.vrow');
    const from = [...this.#rows].find(([, el]) => el === row)?.[0];
    if (from === undefined) return;
    e.preventDefault();
    const abort = new AbortController();
    const base = from * this.rowHeight;
    this.#drag = { from, to: from, y: base, row, abort, pointerY: e.clientY, frame: 0 };
    const d = this.#drag;
    const startAt = e.clientY + this.el.scrollTop;
    row.classList.add('dragging');
    this.space.classList.add('sorting');
    const update = () => {
      d.y = clamp(base + d.pointerY + this.el.scrollTop - startAt, 0, (this.#items.length - 1) * this.rowHeight);
      d.to = Math.round(d.y / this.rowHeight);
      for (const [i, el] of this.#rows) this.#place(el, i);
    };
    const auto = () => {
      const box = this.el.getBoundingClientRect();
      const edge = 60;
      const speed = d.pointerY < box.top + edge ? -8 : d.pointerY > box.bottom - edge ? 8 : 0;
      if (speed) { this.el.scrollTop += speed; this.#draw(); update(); }
      d.frame = requestAnimationFrame(auto);
    };
    d.frame = requestAnimationFrame(auto);
    const opts = { signal: abort.signal };
    addEventListener('pointermove', (ev) => { if (ev.pointerId === e.pointerId) { d.pointerY = ev.clientY; update(); } }, opts);
    addEventListener('pointerup', (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      const { to } = d;
      this.#cancelDrag();
      if (to !== from) this.onMove(from, to); else this.refresh();
    }, opts);
    addEventListener('pointercancel', () => this.#cancelDrag(), opts);
  }

  #cancelDrag() {
    const d = this.#drag;
    if (!d) return;
    d.abort.abort();
    cancelAnimationFrame(d.frame);
    d.row.classList.remove('dragging');
    this.space.classList.remove('sorting');
    this.#drag = null;
    for (const [i, el] of this.#rows) this.#place(el, i);
  }
}
