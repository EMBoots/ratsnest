// What's open in the middle: the 3D view, a page, or both side by side.
import { $, I, emit, esc, ic, on, prefs } from '../core.js';
import { S, flush, pageOf } from '../store.js';

export const T = { open: [], active: null, mode: '3d' };        // tabs are page ids, or 'cables' for the cable list
const known = (t) => t === 'cables' || !!pageOf(t);
export const titleOf = (t) => (t === 'cables' ? 'Cable list' : pageOf(t)?.title || 'Untitled');
const roomy = () => innerWidth > 1180;

export function restoreTabs() {
  const was = prefs.get('tabs:' + S.id, null);
  T.open = (was?.open || []).filter(known);
  T.active = known(was?.active) ? was.active : T.open[0] || null;
  T.mode = T.active && ['3d', 'split', 'doc'].includes(was?.mode) ? was.mode : '3d';
  if (!was && S.site.pages.length && roomy()) { const first = S.site.pages.filter(p => !p.parent).sort((a, b) => a.order - b.order)[0]; T.open = [first.id]; T.active = first.id; T.mode = 'split'; }
  changed();
}
function changed() { prefs.set('tabs:' + S.id, T); draw(); emit('tabs'); }
export function openTab(t, mode) {
  if (!known(t)) return;
  if (!T.open.includes(t)) T.open.push(t);
  T.active = t;
  T.mode = mode || (T.mode === '3d' ? (roomy() && t !== 'cables' ? 'split' : 'doc') : T.mode);
  document.body.dataset.pane = 'center';
  changed();
}
export function closeTab(t) {
  const i = T.open.indexOf(t);
  if (i < 0) return;
  T.open.splice(i, 1);
  if (T.active === t) T.active = T.open[Math.min(i, T.open.length - 1)] || null;
  if (!T.active) T.mode = '3d';
  changed();
}
export function setMode(m) {
  if (m !== '3d' && !T.active) { const p = S.site.pages[0]; if (!p) return emit('newpage'); return openTab(p.id, m); }
  T.mode = m;
  changed();
}
/** make sure the 3D view is showing (someone followed a link to a thing in it) */
export function show3d() { if (T.mode === 'doc') setMode(roomy() ? 'split' : '3d'); document.body.dataset.pane = 'center'; }
function draw() {
  T.open = T.open.filter(known);
  document.body.dataset.mode = T.mode;
  $('#tabs').innerHTML = T.open.map(t => `<div class="tab${t === T.active && T.mode !== '3d' ? ' on' : ''}" data-tab="${esc(t)}"><button type="button" class="tab-t" title="${esc(titleOf(t))}">${ic(t === 'cables' ? 'table' : 'page')}<span>${esc(titleOf(t))}</span></button><button type="button" class="tab-x" title="Close">${I.x}</button></div>`).join('');
  document.querySelectorAll('#modes [data-mode]').forEach(b => { b.classList.toggle('on', b.dataset.mode === T.mode); b.setAttribute('aria-pressed', b.dataset.mode === T.mode); });
}
export function initTabs() {
  $('#tabs').addEventListener('click', e => { const t = e.target.closest('.tab')?.dataset.tab; if (!t) return; if (e.target.closest('.tab-x')) closeTab(t); else openTab(t); });
  $('#tabs').addEventListener('auxclick', e => { const t = e.target.closest('.tab')?.dataset.tab; if (t && e.button === 1) closeTab(t); });
  $('#modes').addEventListener('click', e => { const m = e.target.closest('[data-mode]')?.dataset.mode; if (m) setMode(m); });
  on('open', restoreTabs);
  on('pages', () => { const gone = T.active && !known(T.active); draw(); if (gone) { T.active = T.open[0] || null; if (!T.active) T.mode = '3d'; changed(); } });
  addEventListener('pagehide', () => flush());
}
