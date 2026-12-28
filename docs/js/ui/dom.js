const NS = 'http://www.w3.org/2000/svg';

/** Builds an element. Text is always inserted as text, so song tags can never inject markup. */
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

const PATHS = {
  play: ['M8 5.2v13.6L19 12z', 1], pause: ['M7 5h3.6v14H7zM13.4 5H17v14h-3.6z', 1],
  next: ['M5 5.5v13l9.5-6.5zM16 5.5h2.8v13H16z', 1], prev: ['M19 5.5v13L9.5 12zM5.2 5.5H8v13H5.2z', 1],
  shuffle: ['M3 7h3.5c5 0 6 10 11 10H21M3 17h3.5c1.8 0 3-1.300 4-3M13.500 10c1-1.700 2.200-3 4-3H21M18.500 4.500 21 7l-2.500 2.500M18.500 14.500 21 17l-2.500 2.500'],
  repeat: ['M4 11V9.500A3.500 3.500 0 0 1 7.500 6H20M17.500 3.500 20 6l-2.500 2.500M20 13v1.500a3.500 3.500 0 0 1-3.500 3.500H4M6.500 20.500 4 18l2.500-2.500'],
  repeat1: ['M4 11V9.500A3.500 3.500 0 0 1 7.500 6H20M17.500 3.500 20 6l-2.500 2.500M20 13v1.500a3.500 3.500 0 0 1-3.500 3.500H4M6.500 20.500 4 18l2.500-2.500M10.800 10.500 12.300 9.500v5'],
  heart: ['M12 20s-7.500-4.600-7.500-10A4.300 4.300 0 0 1 12 7.400 4.300 4.300 0 0 1 19.500 10c0 5.400-7.500 10-7.500 10z'],
  heartfull: ['M12 20s-7.500-4.600-7.500-10A4.300 4.300 0 0 1 12 7.400 4.300 4.300 0 0 1 19.500 10c0 5.400-7.500 10-7.500 10z', 1],
  more: ['M5 10.300a1.700 1.700 0 1 0 0 3.400 1.700 1.700 0 0 0 0-3.400zM12 10.300a1.700 1.700 0 1 0 0 3.400 1.700 1.700 0 0 0 0-3.400zM19 10.300a1.700 1.700 0 1 0 0 3.400 1.700 1.700 0 0 0 0-3.400z', 1],
  plus: ['M12 5v14M5 12h14'], search: ['M10.500 4.500a6 6 0 1 0 0 12 6 6 0 0 0 0-12zM15 15l4.500 4.500'],
  list: ['M4 7h16M4 12h16M4 17h10'], queue: ['M4 6h16M4 11h16M4 16h8M16 14v6l4.500-3z'],
  gear: ['M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 3v3M12 18v3M3 12h3M18 12h3M5.600 5.600l2.200 2.200M16.200 16.200l2.200 2.200M18.400 5.600l-2.200 2.200M7.800 16.200l-2.200 2.200'],
  down: ['M5 9l7 7 7-7'], back: ['M15 5l-7 7 7 7'], right: ['M9 5l7 7-7 7'], close: ['M6 6l12 12M18 6 6 18'],
  note: ['M9 18V6l10-2v12M9 18a2.500 2.500 0 1 1-5 0 2.500 2.500 0 0 1 5 0zM19 16a2.500 2.500 0 1 1-5 0 2.500 2.500 0 0 1 5 0z'],
  drag: ['M5 9h14M5 15h14'], clock: ['M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 8v4.500l3 2'], check: ['M5 12.500l4.500 4.500L19 7.500'],
  rewind: ['M5 5v5h5M5.500 10a7.500 7.500 0 1 1-.8 5'], forward: ['M19 5v5h-5M18.500 10a7.500 7.500 0 1 0 .8 5'],
};

export function icon(name) {
  const [d, filled] = PATHS[name];
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', filled ? 'icon solid' : 'icon');
  const p = document.createElementNS(NS, 'path');
  p.setAttribute('d', d);
  svg.append(p);
  return svg;
}

export const iconButton = (name, label, onclick, props = {}) =>
  h('button', { type: 'button', class: 'icon-btn', 'aria-label': label, onclick, ...props }, icon(name));

export function setIcon(btn, name, label) {
  if (btn.dataset.icon !== name) { btn.dataset.icon = name; btn.replaceChildren(icon(name)); }
  if (label) btn.setAttribute('aria-label', label);
}
