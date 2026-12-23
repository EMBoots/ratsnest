// Small shared things: DOM helpers, icons, pop-ups, remembered preferences and the event bus.
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export function h(html) { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; }
export const uid = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
export const cleanHtml = (html) => window.DOMPurify.sanitize(html);
export const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

export const prefs = {
  get(k, d) { try { const v = localStorage.getItem('ratsnest:' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('ratsnest:' + k, JSON.stringify(v)); } catch { /* private window */ } },
};
const subs = {};
export const on = (ev, fn) => { for (const e of ev.split(' ')) (subs[e] ||= []).push(fn); };
export const emit = (ev, x) => (subs[ev] || []).forEach(fn => fn(x));

export function when(iso) {
  const d = new Date(iso), days = Math.floor((Date.now() - d) / 864e5);
  if (Number.isNaN(+d)) return '';
  if (days < 1 && new Date().getDate() === d.getDate()) return 'today';
  if (days < 2) return 'yesterday';
  if (days < 14) return `${days} days ago`;
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

// ------------------------------------------------------------ icons (line icons shared with Peeg, plus the networky ones)
const PATHS = {
  outliner: '<path d="M4 5h6M8 10h8M8 15h8M8 20h8M6 5v15"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  notes: '<path d="M5 3h14v12l-6 6H5z"/><path d="M13 21v-6h6"/>',
  checklists: '<path d="m4 6 2 2 3-3M4 13l2 2 3-3M4 20l2 2 3-3"/><path d="M12 7h8M12 14h8M12 21h8"/>',
  eye: '<path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="2.6"/>',
  eyeoff: '<path d="M3 3l18 18M10.6 6.1A10 10 0 0 1 12 6c6.5 0 10 6 10 6a17 17 0 0 1-3.2 3.9M6.6 6.6C3.7 8.3 2 12 2 12s3.5 6 10 6a9.7 9.7 0 0 0 4.4-1"/>',
  mesh: '<path d="M12 3 4 7.5v9L12 21l8-4.5v-9z"/><path d="M12 12 4 7.5M12 12l8-4.5M12 12v9"/>',
  folder: '<path d="M3 6h6l2 2h10v11H3z"/>',
  page: '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5"/>',
  history: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5M12 7v5l3 2"/>',
  pin: '<path d="M9 3h6l-1 6 4 4H6l4-4z"/><path d="M12 13v8"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6"/>',
  camera: '<path d="M3 8h4l2-3h6l2 3h4v12H3z"/><circle cx="12" cy="13.5" r="3.5"/>',
  copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="1"/><path d="M15.5 8.5V4.5h-11v11h4"/>',
  target: '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>',
  pencil: '<path d="M4 20l1-4L16 5l3 3L8 19z"/><path d="M14 7l3 3"/>',
  full: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3.5 2"/>',
  inspect: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M8 9h8M8 13h8M8 17h5"/>',
  home: '<path d="M3 11 12 4l9 7"/><path d="M5 10v10h14V10"/><path d="M10 20v-5h4v5"/>',
  chev: '<path d="m6 9 6 6 6-6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="m11 12 8-8M16 7l3 3"/>',
  bell: '<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15z"/><path d="M10 21a2 2 0 0 0 4 0"/>',
  bold: '<path d="M7 5h6a3.5 3.5 0 0 1 0 7H7zM7 12h7a3.5 3.5 0 0 1 0 7H7z"/>',
  italic: '<path d="M10 5h8M6 19h8M14 5l-4 14"/>',
  strike: '<path d="M4 12h16M16.5 7.5C16 6 14.3 5 12 5 9.4 5 8 6.3 8 8c0 1.5 1 2.4 2.7 3M8 16.5C8.5 18 10.1 19 12.3 19c2.6 0 4.2-1.3 4.2-3 0-.8-.3-1.5-.9-2"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1.2 1.2M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1.2-1.2"/>',
  ul: '<path d="M9.5 6H20M9.5 12H20M9.5 18H20"/><circle cx="4.8" cy="6" r=".9"/><circle cx="4.8" cy="12" r=".9"/><circle cx="4.8" cy="18" r=".9"/>',
  ol: '<path d="M10 6h10M10 12h10M10 18h10M4 4.5 5.5 4v5M3.5 14.5c.3-1 2.6-1.2 2.6.4 0 1.2-2.6 2.4-2.6 3.6h2.8"/>',
  todo: '<rect x="3.5" y="4" width="6.5" height="6.5" rx="1.2"/><path d="m4.6 16.4 1.8 1.8 3.2-3.4M13.5 7.3H20M13.5 16.5H20"/>',
  quote: '<path d="M5 5v14M9.5 7H20M9.5 12H20M9.5 17h7"/>',
  callout: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M8 11v5M8 7.8v.4M12 9h5.5M12 13h5.5M12 17h3"/>',
  codeblk: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="m9 9.5-2.5 2.5L9 14.5M15 9.5l2.5 2.5-2.5 2.5M13 8.5l-2 7"/>',
  hr: '<path d="M3 12h18M7 6.5h10M7 17.5h10" />',
  table: '<rect x="3" y="5" width="18" height="14" rx="1.5"/><path d="M3 10h18M3 14.5h18M9.5 10v9M15 10v9"/>',
  image: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="1.8"/><path d="m21 16-5-5-8.5 8"/>',
  embed: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 9.5h5M7 13h7M7 16h4"/><rect x="15.5" y="8.5" width="2.5" height="2.5" rx=".5"/>',
  wiki: '<path d="M8 4H5v16h3M16 4h3v16h-3M10 12h4"/>',
  md: '<rect x="2.5" y="6" width="19" height="12" rx="2"/><path d="M6 15V9l2.5 3L11 9v6M16 9v6M13.8 12.8 16 15l2.2-2.2"/>',
  h1: '<path d="M4 6v12M11 6v12M4 12h7M16 9.5 18.5 8v10"/>',
  h2: '<path d="M4 6v12M11 6v12M4 12h7M15 10a2.1 2.1 0 0 1 4.2.4c0 2-4.2 4-4.2 7.6h4.6"/>',
  h3: '<path d="M4 6v12M11 6v12M4 12h7M15 8h4.3l-2.6 3.6a2.7 2.7 0 1 1-2 4.6"/>',
  code: '<path d="M4 9h3l1.5-2h5L15 9h2l2-2h1.5v8H19l-2-2h-1.5v3.5h-9L4 14z"/><path d="M9 12.5h4"/>',
  rack: '<rect x="5" y="3" width="14" height="18" rx="1.5"/><path d="M5 8h14M5 13h14M8 5.5h2M8 10.5h2M8 15.5h2"/>',
  room: '<path d="M4 20V4h16v16h-6M4 20h5M9 20a5 5 0 0 1 5-5v5"/>',
  cable: '<path d="M4 4h5v5H4zM15 15h5v5h-5zM6.5 9v3a4 4 0 0 0 4 4H15"/>',
  port: '<path d="M4 6h16v12h-4v2H8v-2H4z"/><path d="M8 6v4M11 6v4M14 6v4M17 6v4"/>',
  plug: '<path d="M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4"/>',
  unplug: '<path d="M10 3v4M15 5v3M7 8h11v3a6 6 0 0 1-1 3.3M14 16.700a6 6 0 0 1-7-5.700V9M12 17v4M4 4l16 16"/>',
  xray: '<rect x="4" y="4" width="11" height="11" rx="1"/><rect x="9" y="9" width="11" height="11" rx="1" stroke-dasharray="2 2"/>',
  globe: '<circle cx="12" cy="12" r="8.500"/><path d="M3.500 12h17M12 3.500c5 5 5 12 0 17M12 3.500c-5 5-5 12 0 17"/>',
  flag: '<path d="M5 21V4h12l-2.500 4L17 12H5"/>',
  check: '<path d="m5 12.500 4.500 4.500L19 7.500"/>',
  warn: '<path d="M12 3.500 2.800 19.500h18.400z"/><path d="M12 10v4.500M12 17v.010"/>',
  x: '<path d="m6 6 12 12M18 6 6 18"/>',
  move: '<path d="M12 3v18M3 12h18M9.500 5.500 12 3l2.500 2.500M9.500 18.500 12 21l2.500-2.500M5.500 9.500 3 12l2.500 2.500M18.500 9.500 21 12l-2.500 2.500"/>',
  dots: '<circle cx="5.500" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="18.500" cy="12" r="1"/>',
  split: '<rect x="3.500" y="4.500" width="17" height="15" rx="1.500"/><path d="M12 4.500v15"/>',
  top: '<rect x="4" y="4" width="16" height="16" rx="1.500"/><path d="M4 11h8V4M12 20v-4"/>',
  front: '<rect x="5" y="4" width="14" height="16" rx="1"/><path d="M8 8h8M8 12h8M8 16h8"/>',
  back: '<rect x="5" y="4" width="14" height="16" rx="1"/><path d="M8 9h3v3H8zM13 9h3v3h-3zM8 16h8"/>',
  box: '<path d="M12 3 4 7v10l8 4 8-4V7z"/><path d="M4 7l8 4 8-4M12 11v10"/>',
  down: '<path d="M12 4v12M7 11.500l5 5 5-5M5 20h14"/>',
  up: '<path d="M12 16V4M7 8.500l5-5 5 5M5 20h14"/>',
  wifi: '<path d="M3 9.500a13 13 0 0 1 18 0M6.200 13a8.500 8.500 0 0 1 11.600 0M9.300 16.300a4 4 0 0 1 5.400 0"/><circle cx="12" cy="19" r=".8"/>',
  pc: '<rect x="3.500" y="4.500" width="17" height="11.500" rx="1.500"/><path d="M12 16v3.500M8 19.500h8"/>',
  phone: '<path d="M6 3.500h3l1.500 4.500-2 1.500a12 12 0 0 0 6 6l1.500-2 4.500 1.500v3a2 2 0 0 1-2 2A15 15 0 0 1 4 5.500a2 2 0 0 1 2-2z"/>',
  undo: '<path d="M8 5 4 9l4 4"/><path d="M4 9h10a5.500 5.500 0 0 1 0 11h-3"/>',
};
export const I = Object.fromEntries(Object.entries(PATHS).map(([k, v]) => [k, `<svg viewBox="0 0 24 24" aria-hidden="true">${v}</svg>`]));
export const ic = (k) => `<span class="ic">${I[k] || ''}</span>`;
export const KIND_ICON = { switch: 'port', router: 'globe', firewall: 'warn', isp: 'globe', panel: 'table', server: 'rack', nas: 'box', nvr: 'camera', ups: 'plug', pdu: 'plug', ap: 'wifi', camera: 'camera', jack: 'port', phone: 'phone', pc: 'pc', printer: 'page', iot: 'box', other: 'box' };

// ------------------------------------------------------------ pop-ups
let toastT = 0;
export function toast(text, action) {
  const el = $('#toast');
  el.innerHTML = `<span>${esc(text)}</span>${action ? `<button class="btn sm">${esc(action.label)}</button>` : ''}`;
  el.classList.remove('hidden');
  if (action) el.querySelector('button').onclick = () => { el.classList.add('hidden'); action.run(); };
  clearTimeout(toastT);
  toastT = setTimeout(() => el.classList.add('hidden'), action ? 7000 : 3600);
}
let closeMenuNow = null;
/** items: { label, icon?, sc?, on?, danger?, run } | '-' | { head } */
export function menu(at, items) {
  closeMenuNow?.();
  const el = h('<div class="menupop" role="menu"></div>');
  for (const it of items.filter(Boolean)) {
    if (it === '-') { el.append(h('<div class="mp-sep"></div>')); continue; }
    if (it.head) { el.append(h(`<div class="mp-h">${esc(it.head)}</div>`)); continue; }
    const b = h(`<button class="mp-item${it.danger ? ' danger' : ''}" role="menuitem">${it.on !== undefined ? `<span class="ic">${it.on ? I.check : ''}</span>` : it.icon ? ic(it.icon) : '<span class="ic"></span>'}<span>${esc(it.label)}</span>${it.sc ? `<kbd>${esc(it.sc)}</kbd>` : ''}</button>`);
    b.onclick = () => { close(); it.run(); };
    el.append(b);
  }
  document.body.append(el);
  const r = at.getBoundingClientRect?.() || { left: at.x, right: at.x, bottom: at.y, top: at.y };
  el.style.left = Math.max(4, Math.min(innerWidth - el.offsetWidth - 4, r.left)) + 'px';
  el.style.top = Math.max(4, r.bottom + el.offsetHeight + 6 > innerHeight ? r.top - el.offsetHeight - 3 : r.bottom + 3) + 'px';
  const out = (e) => { if (!el.contains(e.target)) { close(); if (at.contains?.(e.target)) { e.preventDefault(); e.stopPropagation(); at.addEventListener('click', ev => ev.stopImmediatePropagation(), { once: true, capture: true }); } } };
  const key = (e) => {
    const bs = $$('.mp-item', el), i = bs.indexOf(document.activeElement);
    if (e.key === 'Escape') { e.stopPropagation(); close(); at.focus?.(); }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); bs[(i + (e.key === 'ArrowDown' ? 1 : -1) + bs.length) % bs.length].focus(); }
  };
  const close = closeMenuNow = () => { el.remove(); removeEventListener('pointerdown', out, true); removeEventListener('keydown', key, true); closeMenuNow = null; };
  addEventListener('pointerdown', out, true);
  addEventListener('keydown', key, true);
  el.querySelector('button')?.focus();
}
/** a dialog; body is HTML. buttons: { label, primary?, danger?, run(el) → false keeps it open } */
export function dialog(title, body, buttons = []) {
  const back = h(`<div class="modal"><div class="modal-card" role="dialog" aria-modal="true" aria-label="${esc(title)}"><div class="modal-h"><b>${esc(title)}</b><button class="hbtn" data-x title="Close (Esc)">${I.x}</button></div><form class="modal-b">${body}<div class="modal-f"></div></form></div></div>`);
  const was = document.activeElement, form = $('form', back);
  const close = () => { back.remove(); removeEventListener('keydown', key, true); was?.focus?.(); };
  const key = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
  for (const b of buttons) {
    const el = h(`<button type="${b.primary ? 'submit' : 'button'}" class="btn${b.primary ? ' primary' : ''}${b.danger ? ' danger' : ''}">${esc(b.label)}</button>`);
    if (!b.primary) el.onclick = () => { if (b.run?.(form) !== false) close(); };
    $('.modal-f', back).append(el);
  }
  form.onsubmit = async (e) => { e.preventDefault(); const p = buttons.find(b => b.primary); if (!p || (await p.run?.(form)) !== false) close(); };
  back.addEventListener('pointerdown', e => { if (e.target === back) close(); });
  $('[data-x]', back).onclick = close;
  document.body.append(back);
  addEventListener('keydown', key, true);
  ($('input, select, textarea', form) || $('.modal-f .btn.primary', back) || $('[data-x]', back)).focus();
  return { el: back, close };
}
export function download(name, text, type = 'application/json') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
